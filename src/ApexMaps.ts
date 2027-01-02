/**
 * ApexMaps: interactive geographic data visualization for the ApexCharts
 * ecosystem.
 *
 * The public surface is a single declarative, JSON-serialisable options tree
 * (tier 1), a layer engine underneath (tier 2), and imperative controllers for
 * anything inherently temporal (tier 3, currently `map.camera`).
 *
 * @module ApexMaps
 */

import {
  injectStyle,
  LicenseManager,
  noticeKeyless,
  OSThemeWatcher,
  planAtLeast,
  Watermark,
} from 'apex-commons'
import type { ApexPlan } from 'apex-commons'
import { geoGraticule } from 'd3-geo'

import css from './ApexMaps.css'
import { BaseChart } from './core/BaseChart'
import {
  buildConfig,
  applyResponsive,
  applySceneOverlay,
  hasScenes,
  merge,
  mergeOptions,
  passedOption,
} from './core/Config'
import type { SceneOverlay } from './core/Config'
import { resolveTheme, THEME_DEFAULTS } from './core/Theme'
import type { MapTheme } from './core/Theme'
import { A11y } from './core/A11y'
import type { A11yStop } from './core/A11y'
import type { PremiumFeature } from './core/premium'
import {
  resolveMap,
  registerMap,
  registerLayout,
  listMaps,
  mapMeta,
  attributionFor,
} from './core/MapRegistry'
import {
  installCatalogue,
  setGeoSource,
  geoPacks,
  geoPack,
  geoLayouts,
  layoutIdFor,
  type GeoFetcher,
  type GeoPack,
} from './core/GeoCatalogue'
import type { MapMeta } from './core/MapRegistry'
import type { LayoutPack } from './geo/HexLayout'
import { buildDorling, dorlingGap, dorlingPlane, DORLING_UNIT } from './geo/Dorling'
import type { DorlingPlane, DorlingRegion, DorlingSeed } from './geo/Dorling'
import { dorlingLayout, dorlingSizeKey, layoutKind, sameLayout } from './core/Layout'
import type { DorlingLayout } from './core/Layout'
import { normalizeGeo } from './geo/GeoData'
import { MAX_TILT, Viewport } from './geo/Viewport'
import { Camera } from './geo/Camera'
import type { CameraTarget } from './geo/Camera'
import type { Rotation } from './geo/Versor'
import { registerProjection, listProjections, isCustomProjection, isGlobe } from './geo/Projections'
import type { ProjectionFactory } from './geo/Projections'
import { SvgRenderer } from './renderers/SvgRenderer'
import { LevelGhost } from './renderers/LevelGhost'
import { LevelReveal, orderFromPoint } from './renderers/LevelReveal'
import type { RevealMark } from './renderers/LevelReveal'
import { LayoutMorph } from './renderers/LayoutMorph'
import type { MorphPair } from './renderers/LayoutMorph'
import { ColumnMotion } from './renderers/ColumnMotion'
import type { ColumnTween } from './renderers/ColumnMotion'
import {
  serializeSvg,
  embedImages,
  rasterize,
  download,
  inheritedBackground,
  blobToDataUrl,
} from './export/Exporter'
import type { ExportOptions } from './export/Exporter'
import { ChoroplethSeries } from './series/Choropleth'
import { BubbleSeries } from './series/Bubble'
import { MarkerSeries } from './series/Marker'
import { markKeyOf } from './series/keys'
import { ArcSeries } from './series/Arc'
import { LineSeries } from './series/Line'
import { HexbinSeries } from './series/Hexbin'
import { SpikeSeries } from './series/Spike'
import {
  CAP_SHARE,
  DEFAULT_TILT,
  heightOptionsOf,
  PixelSeries,
  pixelHeightCap,
  RADIAL_CAP_SHARE,
  radialRoomLimit,
  wantsColumns,
} from './series/Pixel'
import type { ColumnFaceSpec, ColumnHeights } from './series/Pixel'
import type { HexBin } from './geo/Hexbin'
import { clusterLevel, levelScale } from './geo/Cluster'
import { BaseFeatures } from './series/BaseFeatures'
import { HEIGHT_KEY_TALLEST, Legend } from './components/Legend'
import type { LegendSection } from './components/Legend'
import { Tooltip } from './components/Tooltip'
import { Labels, labelAnchor, mainPart } from './components/Labels'
import type { LabelCandidate } from './components/Labels'
import { Annotations, type AnnotationFilter } from './components/Annotations'
import { Breadcrumb } from './components/Breadcrumb'
import type { Crumb } from './components/Breadcrumb'
import { ZoomControls } from './components/ZoomControls'
import type { ZoomControlsState } from './components/ZoomControls'
import { scopeToParent } from './data/Hierarchy'
import { applyTouchAction, ZoomPan } from './interaction/ZoomPan'
import type { SelectBox, SelectBoxPhase } from './interaction/ZoomPan'
import { GlobeRotation } from './interaction/GlobeRotation'
import { registerPalette, listPalettes, getPalette } from './scales/Palettes'
import type { Palette } from './scales/Palettes'
import {
  html,
  remove,
  resolveSize,
  measureLength,
  outerHeight,
  pointerPosition,
  hasDom,
} from './utils/dom'
import { FLOW_BUDGET, motionBudget, prefersReducedMotion, resolveSpeed } from './utils/motion'
import { clearColorCache, darken, withColorScope } from './scales/Color'
import { formatNumber } from './scales/Scale'
import { resolveLocale, fillTemplate, type ResolvedLocale } from './core/Locale'
import { TileLayer } from './renderers/TileLayer'
import type { Scale } from './scales/Scale'
import type { SizeScale } from './scales/SizeScale'
import { resolveJoin } from './data/Join'
import type { JoinResult } from './data/Join'
import { readNumber } from './series/accessors'
import type { Cluster } from './geo/Cluster'
import type {
  Anchor,
  ApexMapsEventMap,
  ApexMapsEventName,
  ApexMapsOptions,
  CameraState,
  DataLabelOptions,
  DrilldownContext,
  DrilldownOptions,
  GeoInput,
  InteractionOptions,
  JoinSpec,
  LayoutOption,
  LegendOptions,
  LonLat,
  MapSource,
  NormalizedFeature,
  NormalizedGeo,
  Padding,
  PixelSeriesOptions,
  ProjectionName,
  ProjectionSpec,
  ResolvedOptions,
  ScreenPoint,
  Series,
  SetViewOptions,
  StrokeOptions,
  WorldBounds,
  WorldPoint,
  ViewChangePayload,
  ViewTarget,
  ViewTransition,
  ZoomControlsOptions,
} from './types'
import { RELEASE } from './release.generated'
import { Story } from './story/Story'
import type { CameraPlan, StoryHost } from './story/Story'
import { resolveStory } from './story/resolve'
import type { SceneState, StoryResolution } from './story/resolve'
import { ScrollDriver } from './story/ScrollDriver'
import { Autoplay } from './story/Autoplay'
import { DeepLink } from './story/DeepLink'
import { StoryControls } from './components/StoryControls'
import type { StoryControlsState } from './components/StoryControls'
import type { SceneTrigger } from './types'
import { installModule } from './modules/contract'
import type { ApexMapsModule, ModuleName } from './modules/contract'
import { findModule, isModule, moduleNote } from './modules/registry'
import type { ElevationRuntime, StoryRuntime } from './modules/hosts'

/** The opt-in modules a map looks for, in the order it attaches them. */
const MODULE_NAMES: readonly ModuleName[] = ['story', 'elevation']

/** Written with `RELEASE` by `npm version` (scripts/write-release.mjs), never by hand. */
const VERSION: string = RELEASE.version

/** The plan that includes the ApexMaps premium features. Basic maps need no key. */
const MAPS_PREMIUM_PLAN: ApexPlan = 'premium'

/**
 * How long a level change takes to settle, in ms.
 *
 * One number for both halves on purpose: the camera settling onto the new
 * level's fit and the outgoing level fading out are the same event seen twice, so
 * they have to start together and end together or the reader sees a copy linger
 * over a map that has already stopped moving.
 */
const LEVEL_TRANSITION = 280

/**
 * How long the incoming level's ripple takes to reach its outermost mark, in ms.
 *
 * Deliberately shorter than `LEVEL_TRANSITION`, so the division is well underway
 * by the time the copy of the old level has gone: the two beats overlap at the
 * edges rather than running one strictly after the other, which reads as one
 * movement instead of two.
 */
const LEVEL_REVEAL_SPREAD = 180

/**
 * How long a pixel map's grow ripple takes to reach its furthest column, and
 * how long each column takes to rise, in ms at the normal animation speed.
 * Measured on the prototype: at these the ripple reads as one wave crossing
 * the map, with each column still visibly rising as the next starts.
 */
const GROW_SPREAD = 600
const GROW_EACH = 450

/** `states.hover.lift` when unset, in pixels at the opening zoom. */
const DEFAULT_LIFT = 6

/**
 * Width of a left or right legend column, in pixels, unless `legend.width` says
 * otherwise. Fixed rather than measured because the plot is sized before the
 * legend has any content to measure, and a plot that resizes once the legend
 * arrives is a visible reflow on every load.
 */
const DEFAULT_LEGEND_WIDTH = 180

/** What the story resolver is told about a map with no story, which it never reads. */
const NO_STORY_BASE = {
  layout: null,
  annotationIds: new Set<string>(),
  generatedIds: new Set<string>(),
  drilldown: false,
  layoutAvailable: () => false,
}

/** The longest a story's entrance waits for its opening scene to land, in ms. */
const STORY_ENTRANCE_HOLD = 1500

/**
 * What drives a story besides `map.story`, built from its resolved options.
 * `key` is those options as JSON, so the set is only rebuilt when they change.
 */
interface StoryDriverSet {
  key: string
  /** The resolution the steps were last bound against. */
  resolution: StoryResolution
  scroll: ScrollDriver | null
  autoplay: Autoplay | null
  deepLink: DeepLink | null
  controls: StoryControls | null
  /** What the drivers found wrong on the page, kept across the resets of `warnings`. */
  warnings: string[]
}

/** A CSS length relative to the window: `vw`, `vh`, `vi`, `vb`, `vmin`, `vmax`, and `svh` and the like. */
const VIEWPORT_UNIT = /[\dsld]v(?:w|h|i|b|min|max)\b/i

/**
 * How far a finger may travel, in pixels, and still be tapping. The same slop
 * ZoomPan uses to tell a drag from a click, so a touch ends its tooltip exactly
 * when ZoomPan stops treating it as a click.
 */
const TAP_SLOP = 4

/** What the plot listens to for touch hovers; see `_handleTouchPointer`. */
const TOUCH_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const

/** The licensed feature set, and why each member is on it, lives in `core/premium`. */

/** A screen-space box, as `[[x0, y0], [x1, y1]]`. */
type ScreenRect = [ScreenPoint, ScreenPoint]

/** Anything the renderer can draw. */
export type AnySeries =
  | ChoroplethSeries
  | BubbleSeries
  | ArcSeries
  | LineSeries
  | MarkerSeries
  | HexbinSeries
  | SpikeSeries
  | BaseFeatures

/** The series kinds bound to geometry, which are the ones a drilldown applies to. */
type FeatureSeries = ChoroplethSeries | BaseFeatures

function isFeatureSeries(series: AnySeries): series is FeatureSeries {
  return series.kind === 'features'
}

/** The series whose rows are marks a reader can walk to one by one: points and routes. */
type ItemSeries = BubbleSeries | MarkerSeries | ArcSeries | LineSeries | SpikeSeries

function isItemSeries(series: AnySeries): series is ItemSeries {
  return (
    series instanceof BubbleSeries ||
    series instanceof MarkerSeries ||
    series instanceof ArcSeries ||
    series instanceof LineSeries ||
    series instanceof SpikeSeries
  )
}

/** A keyboard stop on one bubble, marker or route. */
type ItemStop = Extract<A11yStop, { kind: 'item' }>

/** A resolved mark, uniform across series types, for events and tooltips. */
interface ResolvedMark {
  series: AnySeries
  seriesIndex: number
  key: string
  name?: string
  value: number | null
  datum: unknown
  properties?: Record<string, unknown>
  anchor?: [number, number]
  /** Present only for feature-based series. */
  feature?: NormalizedFeature
  /** Present only when the mark is a point cluster. */
  cluster?: Cluster
  /** Present only when the mark is a hexbin cell. */
  bin?: HexBin
  /** DOM key used by the renderer for this mark. */
  markKey: string | number
}

/**
 * One level of a drilldown, held so that climbing back is exact and synchronous:
 * the geometry that was on screen, where the camera was, and what the caller had
 * set as `geo.map`.
 */
interface DrillFrame {
  /** `geo.map` as the caller had it at this level. */
  mapSource: MapSource | null | undefined
  mapId?: string
  mapMeta?: MapMeta
  /** The geometry that was displayed, already scoped if that level was drilled. */
  geo: NormalizedGeo
  camera: CameraState
  /** Key of the feature that was clicked to leave this level. */
  key: string
  /**
   * The Dorling layout that level was drawn as, held with it so that climbing
   * back shows the same circles without solving them again. Null when the
   * level was drawn any other way.
   */
  dorling: DorlingState | null
}

/**
 * How a drill or a climb runs. A click takes every default; a story scene
 * takes others, so that a route through several levels shows only where it
 * ends up and the scene's own announcement is the only one.
 */
interface LevelChangeOptions {
  /**
   * `'cut'` swaps the level at once: no framing flight, no fading copy, no
   * ripple, and the new level lands on its own fit. `'full'`, the default,
   * animates as the drilldown options and the reader's motion setting say.
   */
  motion?: 'cut' | 'full'
  /**
   * Ease the camera onto the new level's fit before resolving. False resolves
   * as soon as the level is on screen and leaves the camera where the handoff
   * put it, for the caller's own move to carry on from. Default true.
   */
  settle?: boolean
  /** Announce the new level to assistive technology. Default true. */
  announce?: boolean
}

/** Two drill trails name the same levels. */
function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i])
}

/**
 * A Dorling layout on screen: the boundaries its circles stand for, and the
 * last solve, which the next solve on the same seeds starts from so that a
 * circle stays where the reader last saw it.
 */
interface DorlingState {
  /** Where the circles are seeded from, kept so a new solve needs no new seeds. */
  seeding: DorlingSeeding
  /** What the radii were worked out under, function fields aside. */
  sizeKey: string
  /** The gap the circles were packed with, in pixels at the size the map opened at. */
  gap: number
  /**
   * The size of each region, in the order of `seeding.regions`. A new solve is
   * asked for by these numbers changing, never by the options that produced
   * them: an accessor written inline is a new function on every framework
   * render, and reads the same numbers.
   */
  values: (number | null)[]
  /** Where the last solve left each circle, and its largest radius, in solve units. */
  solution: { x: Float64Array; y: Float64Array; rMax: number }
  /** The radius scale, in solve units, for the size legend. */
  scale: SizeScale
  /** The size each region was drawn at, by key, for the tooltip, table and keyboard. */
  sizes: Map<string, number | null>
  /** What the size measures (see `DorlingLayoutOptions.name`). */
  name: string
  /** The size field when it is a string, which the tooltip then leaves out of its extras. */
  field?: string
  /** Debug notes about this solve, reported with every build of the series. */
  notes: string[]
}

/**
 * The seeds of a Dorling layout: each region's place on the geography, moved
 * into the solve plane. Only the geography decides them (the region set, the
 * projection, its turn and the framing), so new sizes or a new gap solve again
 * from the same seeds without going back to the boundaries.
 */
interface DorlingSeeding {
  /** The real boundaries as loaded, which the circles are computed from. */
  base: { id?: string; meta?: MapMeta; geo: NormalizedGeo }
  /** The region set the circles stand for, read before they replaced the boundaries. */
  setId?: string
  /** Region set, projection, turn and framing the seeds were taken under. */
  seedKey: string
  /**
   * Whether the seeds came from a flat copy of a globe. Then the circles are
   * not on the pixels the geography was drawn on, and a camera aimed at one
   * means nothing on the other.
   */
  fromGlobe: boolean
  /** The base features, one group per key, in the order of `regions`. */
  groups: NormalizedFeature[][]
  regions: DorlingRegion[]
  plane: DorlingPlane
  /** Keys of the circles in solve order, so a warm start is only used on the same circles. */
  keys: string[]
  /** Notes about the seeding, reported with every solve made from it. */
  notes: string[]
}

/**
 * A region set token for inline geometry, which has no id to compare. Keyed by
 * the object itself, which the options carry by reference, so toggling one
 * inline map between its boundaries and a layout pairs its regions for a morph,
 * and two different inline maps still never do.
 */
const INLINE_SETS = new WeakMap<object, string>()
let inlineSets = 0

/** A timestamp in ms, for the debug note on a slow Dorling solve. */
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

interface GlobalScope {
  instances: { id: string; instance: ApexMaps }[]
}

const GLOBAL: GlobalScope = (() => {
  const scope = (typeof globalThis !== 'undefined' ? globalThis : {}) as Record<string, unknown>
  scope.ApexMapsGlobal = (scope.ApexMapsGlobal as GlobalScope) ?? {
    instances: [],
  }
  return scope.ApexMapsGlobal as GlobalScope
})()

// Install the built-in geometry catalogue: loader closures only, so this costs no
// network and no geometry bytes. Called here rather than by a bare side-effect
// import because the package declares `sideEffects: false`, and a bundler is
// entitled to drop an import whose result nothing references.
installCatalogue()

class ApexMaps extends BaseChart {
  userOptions: ApexMapsOptions
  config: ResolvedOptions

  readonly viewport = new Viewport()
  renderer: SvgRenderer | null = null
  camera: Camera | null = null
  geo: NormalizedGeo | null = null

  /** Data series, excluding the basemap pseudo-series. */
  series: (
    | ChoroplethSeries
    | BubbleSeries
    | ArcSeries
    | LineSeries
    | MarkerSeries
    | HexbinSeries
    | SpikeSeries
  )[] = []
  /** What actually gets drawn: the series, or the basemap when there are none. */
  renderTargets: AnySeries[] = []
  /** World-space label anchors per feature index. */
  anchors = new Map<number, Anchor>()

  selection = new Set<string>()
  hovered: { seriesId: string; markKey: string | number } | null = null
  warnings: string[] = []
  rendered = false
  mapId?: string
  mapMeta?: MapMeta

  /**
   * Set by `destroy()` and never cleared: an instance is not reusable.
   *
   * `render()` is async (geometry may be a URL or a lazy pack), so a caller that
   * renders and tears down without awaiting leaves the tail of a render running
   * against a destroyed map. `rendered` cannot stand in for this, because it is
   * only set at the end of that same tail.
   */
  private _destroyed = false

  /**
   * Which geometry request is the current one. Bumped by every request that is
   * going to replace the geometry (`render()`, a map change through
   * `updateOptions`), and compared after the await.
   *
   * Two loads can be in flight at once: a map picker clicked twice, or a wrapper
   * pushing new options while the first render is still fetching. `resolveMap`
   * dedupes loads of one id but says nothing about the order of two different
   * ones, so without this whichever response happened to arrive last was drawn,
   * and the map showed one geography while `config.geo.map` named another.
   */
  private _geoLoad = 0

  /**
   * The `_geoLoad` token of the map change through `updateOptions` still
   * waiting on its geometry, or 0 when none is. A token rather than a count of
   * loads in flight, because only the current one matters: a superseded load
   * will never be drawn, and counting it kept drilldown switched off on the map
   * that replaced it until the stale request settled, or for good if it hung.
   */
  private _mapChangeLoading = 0

  /** The last `render()`, handed back by an `updateOptions` that lands during it. */
  private _rendering: Promise<this> | null = null

  /**
   * Counts `render()` calls, so an older one still loading can tell that a newer
   * one has taken over. Both share `_geoLoad`, and each would otherwise keep
   * bumping the token the other is waiting on: with cached geometry that settles
   * in a microtask, two overlapping renders cancelled each other forever and
   * starved the page. Only the newest render reloads; an older one hands its
   * caller the newer one's promise instead.
   */
  private _renderCall = 0

  /** Releases this map's use of the injected stylesheet. */
  private _releaseCss: (() => void) | null = null

  /** The story module's runtime on this map, once attached (never swapped or dropped). */
  private _storyRuntime: StoryRuntime | null = null
  /** The elevation module's runtime on this map, once attached (never swapped or dropped). */
  private _elevationRuntime: ElevationRuntime | null = null
  /** The modules this map found on its own contract, by name. */
  private readonly _attached = new Map<ModuleName, ApexMapsModule<ModuleName, any, any>>()
  /** Modules found on an incompatible contract, for `_warnModules`. */
  private readonly _moduleMismatch = new Map<ModuleName, ApexMapsModule<ModuleName, any, any>>()
  /** Releases this map's use of each module stylesheet, by module: one use per module per map. */
  private readonly _moduleCss = new Map<ModuleName, () => void>()

  /**
   * The OS colour scheme, for `theme.mode: 'auto'`, which re-themes the map when
   * the OS switches. Made while the mode is `'auto'` and disposed when it is
   * not, so a map that never asks for it never touches `matchMedia`.
   */
  private _os: OSThemeWatcher | null = null

  /** The theme of the last render or `updateOptions`; see `core/Theme`. */
  private _theme: MapTheme | null = null

  /** The theme options `_theme` was read for. */
  private _themeKey = ''

  /** The font this map wrote on its container, so it removes only its own. */
  private _themeFont: string | null = null

  /** The design-system custom properties this map wrote on its container. */
  private _themeVars: string[] = []

  /** Levels drilled into, outermost first. Empty at the top level. */
  readonly drillPath: { key: string; name?: string; mapId?: string }[] = []

  plot: HTMLElement | null = null
  legend: Legend | null = null
  tooltip: Tooltip | null = null
  labels: Labels | null = null
  annotations: Annotations | null = null
  a11y: A11y | null = null
  zoomPan: ZoomPan | null = null
  globe: GlobeRotation | null = null
  breadcrumb: Breadcrumb | null = null
  zoomControls: ZoomControls | null = null

  private _listeners: Partial<Record<string, ((payload: never) => void)[]>> = {}
  /**
   * Premium features this map's current options put into use. Rebuilt from the
   * resolved config on every `_checkPremium`, so removing the option removes the
   * watermark: a mark that outlives what caused it describes the map's history
   * rather than the map, and reads as a bug. Responsive rules and the framework
   * wrappers both rewrite the config routinely, so this is a normal event, not
   * an edge case.
   */
  private readonly _premiumUsed = new Set<PremiumFeature>()
  /** True while `render()` awaits the geometry, before `_checkPremium` has run. */
  private _geometryPending = false
  /**
   * Premium features used imperatively, which nothing writes to yet.
   *
   * The set above cannot hold these: a morph transition, a story step or a
   * playback run leaves no option behind to recompute from, so recording it there
   * would clear the watermark the moment the animation ended. Anything triggered
   * by a call rather than by config belongs here, and here it stays for the life
   * of the instance.
   */
  private readonly _premiumInvoked = new Set<PremiumFeature>()
  private _resizeObserver: ResizeObserver | null = null
  /** Set while a size in viewport units is being kept in step with the window. */
  private _onWindowResize: (() => void) | null = null
  /** Axes whose unreadable `chart` size has been warned about, once each. */
  private readonly _warnedSize = new Set<'width' | 'height'>()
  /**
   * The width `responsive` breakpoints were matched against at the last measure
   * (see `_breakpointWidth`), kept so an update between measures resolves its
   * rules the way the last measure did. Zero until the first measure, which
   * matches every breakpoint, as the unmeasured viewport's width always did.
   */
  private _matchedWidth = 0
  private _renderRaf: number | null = null
  private _resizeRaf: number | null = null
  private _rotateRaf: number | null = null
  /** The rotation the map opened at, which `resetView` returns a globe to. */
  private _initialRotation: Rotation = [0, 0, 0]
  /**
   * What the projection was fitted to: the sphere, a `geo.view.fit` box, or the
   * data. The opening view is the identity camera over this, and `resetView`
   * measures it again when asked for a different padding.
   */
  private _fitTarget: unknown = null
  /**
   * The tallest column each pixel series with height may draw, by series index,
   * in screen pixels at the opening zoom. Measured while fitting, because the
   * fit leaves exactly this much room above the tilted ground, and handed to
   * the series so the columns are exactly as tall as the room made for them.
   */
  private _heightCaps = new Map<number, number>()
  /**
   * The options the viewport's tilt and headroom were worked out from (see
   * `_tiltViewKey`). An update that changes them refits; one that does not
   * leaves the map exactly where it is.
   */
  private _builtTiltView = ''
  /**
   * The grow or tween each pixel series' columns are in, by series id: the
   * motion, the series it paints, the heights it is heading for, and the runs
   * it keeps faces for while it plays (see `_drawColumns`).
   */
  private _columnMotion = new Map<
    string,
    { motion: ColumnMotion; series: PixelSeries; to: ColumnHeights; keep: Set<string> }
  >()
  /** The heights each pixel series' columns were last left standing at, by series id. */
  private _columnDrawn = new Map<string, ColumnHeights>()
  /**
   * Set for the length of a draw that follows a data update or a legend toggle,
   * so the columns tween to their new heights. Any other draw (a resize, a new
   * level, a new tilt) puts them straight where they belong.
   */
  private _columnTween = false
  /** The zoom level the height key was last drawn for, since columns ride the zoom. */
  private _heightKeyLevel: number | null = null
  private _enterTimer: ReturnType<typeof setTimeout> | null = null
  private _attribution: HTMLElement | null = null
  /** `geo.tiles`. Built with the renderer, empty until a URL is configured. */
  private tiles: TileLayer | null = null
  private _a11yMounted = false
  private _warnedLinkKeys = false
  private readonly _drillStack: DrillFrame[] = []
  /** Guards against a second click landing while a level is still loading. */
  private _drilling = false
  /** The level being faded out, live only for the length of a level change. */
  private _ghost: LevelGhost | null = null
  /** The level being developed, which outlives the level change by its own tail. */
  private _reveal: LevelReveal | null = null
  /** Regions in flight between two representations of the same set. */
  private _morph: LayoutMorph | null = null
  /** The Dorling layout drawn now, or null when `geo.layout` draws anything else. */
  private _dorling: DorlingState | null = null
  /**
   * Which level change is the current one. Each drill and climb takes the next
   * number, and `_abortLevelChange` takes one too, so a change whose number is
   * no longer this one has been superseded. It then commits nothing further,
   * and leaves the lock, the ghost and the camera to whoever replaced it.
   * `_geoLoad` cannot stand in for this: an abort loads no geometry, and a
   * change that loads none (a climb) never takes a load token at all.
   */
  private _levelChange = 0
  /** The level change in flight: the trail it is heading to, and its promise. */
  private _levelInFlight: { keys: readonly string[]; done: Promise<boolean> } | null = null
  /**
   * The `drillup` a climb still owes, while it eases. An abort emits it at
   * once, so the event lands before anything the abort makes way for, rather
   * than whenever the stopped ease gets round to resolving.
   */
  private _pendingClimb: (() => void) | null = null
  /** Releases a ghost left fading by a level change that did not settle. */
  private _ghostTimer: ReturnType<typeof setTimeout> | null = null
  /** Which `_drillToPath` call is the current one; see `_levelChange`. */
  private _pathToken = 0
  /** The absolute drill in flight: the trail it is heading to, and its promise. */
  private _pathRun: { keys: readonly string[]; done: Promise<string[]> } | null = null
  /** The scene layout change in flight: the layout it asks for, and its promise. */
  private _layoutRun: { layout: LayoutOption | null; done: Promise<boolean> } | null = null
  /** Which `_setLayout` call is the current one; see `_levelChange`. */
  private _layoutToken = 0
  /**
   * Scene state laid over the config (see `SceneOverlay`). Null while no story
   * owns the map, which is also how `toSpec` tells that the level on screen
   * is a scene's doing rather than the page's.
   */
  private _sceneOverlay: SceneOverlay | null = null
  /**
   * Which story-owned annotations a scene shows (see `AnnotationFilter`). Null
   * while no story owns any. Kept on the map rather than on the component,
   * because the component is rebuilt with every viewport (a level change, a
   * resize, a projection change) and the scene's choice has to outlive that.
   */
  private _annotationFilter: AnnotationFilter | null = null
  /**
   * The config without the scene overlay: what the page's own options resolve
   * to, responsive rules included. Kept beside `config` by `_resolveConfig`,
   * and what `toSpec` serialises.
   */
  private _baseConfig: ResolvedOptions
  /**
   * The story controller, or null when the options configure no scenes. Built
   * with the map, so a `goTo` before the first render picks the scene that
   * render opens on.
   */
  story: Story | null = null
  /** The last resolution of the `story` option, and what it was resolved from. */
  private _storyCache: { key: string; resolution: StoryResolution } | null = null
  /** The story's scroll driver, playback rules, deep link and controls. */
  private _storyDrivers: StoryDriverSet | null = null
  /** Whether the URL has been read for the opening scene: once per map, at its first render. */
  private _deepLinkRead = false
  /** Whether the gestures were last attached for a scroll story, which turns some off. */
  private _gesturesForScroll = false
  /** What the map says about the scene on screen, ahead of its own description. */
  private _sceneText: { text: string; description?: string } | null = null
  /**
   * The scene series drawn last, or null for the configured ones. Kept apart
   * from the overlay, because a level change cut short leaves the overlay set
   * and the series it names undrawn, and the next scene has to know.
   */
  private _seriesDrawn: readonly Series[] | null = null
  /** The annotations' notes this map last listed among its warnings. */
  private _annotationNotes: readonly string[] = []

  private readonly _onMarkPointerOver: (event: Event) => void
  private readonly _onMarkPointerMove: (event: Event) => void
  private readonly _onMarkPointerOut: (event: Event) => void
  private readonly _onMarkClick: (event: Event) => void
  private readonly _onKeyDown: (event: KeyboardEvent) => void
  private readonly _onSurfacePointerMove: (event: Event) => void
  private readonly _onSurfacePointerLeave: () => void
  private readonly _onSurfaceClick: (event: Event) => void

  /**
   * The point mark currently hovered by proximity rather than directly. Owning
   * this separately from `hovered` is what lets the direct handlers know when
   * to yield: a pointerout from the feature underneath must not clear a hover
   * that belongs to the bubble beside it.
   */
  private _proximity: { seriesId: string; markKey: string | number } | null = null

  /**
   * Whether the legend's muted classes are held back from the series because
   * the legend is hidden. See `_syncLegendMutePause`.
   */
  private _mutesPaused = false

  /**
   * Whether the current hover was made by a touch pointer. A finger gets no
   * pointerout that means "left", so such a hover stays until the reader does
   * something else; see `_handleTouchPointer`.
   */
  private _touchHover = false
  /** The touch currently down: where it last was and how far it has moved. */
  private _touch: { last: ScreenPoint; travel: number } | null = null
  /** Whether the last pointer to go down on the plot was a finger. */
  private _touchInput = false
  private readonly _onTouchPointer: (event: Event) => void

  constructor(element: HTMLElement, options: ApexMapsOptions = {}) {
    super(element)
    if (!element) throw new TypeError('ApexMaps: a container element is required')

    this.element = element
    this.userOptions = options ?? {}
    this.config = this._baseConfig = buildConfig(this.userOptions)

    this._onMarkPointerOver = this._handleMarkPointerOver.bind(this)
    this._onMarkPointerMove = this._handleMarkPointerMove.bind(this)
    this._onMarkPointerOut = this._handleMarkPointerOut.bind(this)
    this._onMarkClick = this._handleMarkClick.bind(this)
    this._onKeyDown = this._handleKeyDown.bind(this)
    this._onSurfacePointerMove = this._handleSurfacePointerMove.bind(this)
    this._onSurfacePointerLeave = this._handleSurfacePointerLeave.bind(this)
    this._onSurfaceClick = this._handleSurfaceClick.bind(this)
    this._onTouchPointer = this._handleTouchPointer.bind(this)

    this._syncModules()
    const stories = this._storyResolution()
    if (stories.states.length) this.story = new Story(this._storyHost(), stories)

    // No `group` is recorded here on purpose: link groups are read from each
    // peer's live config at broadcast time, so one set through `updateOptions`
    // works, and a snapshot taken now would only ever be stale.
    GLOBAL.instances.push({ id: this.getInstanceId(), instance: this })
  }

  // --- lifecycle ------------------------------------------------------------

  /** Build and draw. Async because geometry may be a URL or a lazy pack. */
  render(): Promise<this> {
    // Kept so an `updateOptions` that arrives while this is still loading can
    // hand the caller this same promise: the render is what will draw it.
    const rendering = this._render()
    this._rendering = rendering
    return rendering
  }

  private async _render(): Promise<this> {
    if (!hasDom()) {
      // SSR: importing and constructing must not throw. Rendering is a no-op until
      // the component hydrates.
      return this
    }
    if (this._destroyed) return this
    const call = ++this._renderCall

    this._syncModules()
    this._mountShell()
    this._measure()

    // Read by the keyless notice's predicate: a map whose geometry is still on
    // the way has not run `_checkPremium` yet, but its options already say
    // whether it will carry the watermark. Cleared on failure too, since a map
    // that never draws never shows one.
    this._geometryPending = true
    let resolved: Awaited<ReturnType<typeof resolveMap>>
    try {
      // Loaded again whenever `updateOptions` changed the map while this load was
      // on the way, so the tail below draws the geometry the config names now,
      // not the geometry it named when render() was called. One tail either way,
      // so interaction, the observer and 'rendered' still happen exactly once.
      // A newer render() that took over while this one loaded owns the reload
      // and the tail, and its promise is the one that settles when the map is
      // drawn, so the caller of this one gets that promise, success or not.
      const newer = () => (!this._destroyed && call !== this._renderCall ? this._rendering : null)
      for (;;) {
        const token = ++this._geoLoad
        try {
          resolved = await resolveMap(this._mapSource())
        } catch (error) {
          const handover = newer()
          if (handover) return handover
          // A load that failed after something newer replaced it is not this
          // map's failure any more: the newer request decides the outcome.
          if (this._destroyed || token === this._geoLoad) throw error
          continue
        }
        const handover = newer()
        if (handover) return handover
        if (this._destroyed || token === this._geoLoad) break
      }
    } finally {
      // Only the newest render speaks for the pending geometry; an older one
      // bowing out must not clear the flag while the newer one still loads.
      if (call === this._renderCall) this._geometryPending = false
    }

    // destroy() may have run while the geometry loaded (a fast unmount, React
    // StrictMode's mount/unmount/mount). Finishing the tail would rebuild the
    // DOM, attach interaction and a ResizeObserver into a container that
    // destroy() has already cleaned, with nothing left to ever clean them again.
    if (this._destroyed) return this
    // A module whose script tag finished while the geometry was on its way
    // (an async or deferred tag, a slow URL) is used by this first draw.
    this._syncModules()

    this.mapId = resolved.id
    this.mapMeta = resolved.meta ?? (resolved.id ? mapMeta(resolved.id) : undefined)

    this.geo = this._ingest(resolved.data)
    this.warnings.push(...this.geo.warnings)

    this._buildViewport()
    // After the fit, which is what places the circles, and before the series,
    // which join to the geometry that will be drawn.
    this._applyDorling()
    this._buildSeries()
    this._draw()
    this._fitDrawnLegend()
    this._configureStory()
    this._entrance()
    this._attachInteraction()
    this._observeResize()
    this._warnUnimplemented()
    this._warnTiles()
    this._reportDiagnostics()
    this._checkPremium()
    this._evaluateLicense()
    this._noticeKeyless()

    this.rendered = true
    this.emit('rendered', { instance: this })
    this._emitViewChange()
    // Last, so the opening scene follows `rendered` and lands on a map that is
    // fully built. It lands as a cut, before the first paint unless it has a
    // level to load. The drivers attach first, because the page can choose the
    // opening scene: a deep link, or where a scroll story's page already is.
    const open = this._attachStoryDrivers()
    this.story?.start(open ?? undefined)
    return this
  }

  /**
   * Say so when a layout covers fewer regions than its boundary pack.
   *
   * A layout is a subset by nature: the US pack has 56 features and every
   * published hex layout places 51, because no layout includes the inhabited
   * territories. That is a decision, and a decision reported once is very
   * different from data quietly going missing. Rows for an unplaced region are
   * dropped by the join like any other unmatched key, so without this the only
   * evidence is a number that fails to appear anywhere on the map.
   *
   * Gathered with the other layout notes on every build of the series, not once
   * at render: every update starts its notes afresh, and a note written only by
   * `render()` was gone after the first `updateSeries`, and never there at all
   * for a layout turned on through `updateOptions`.
   */
  private _layoutCoverage(): string[] {
    const layout = this.mapMeta?.layout as { of?: string; unplaced?: string[] } | undefined
    const unplaced = layout?.unplaced
    if (!layout || !this.geo || !unplaced?.length) return []
    return [
      `this layout places ${this.geo.features.length} of the ${
        this.geo.features.length + unplaced.length
      } regions in ${layout.of ?? 'the boundary pack'}. ` +
        `Deliberately absent: ${unplaced.join(', ')}. ` +
        'Rows keyed to those regions will not appear.',
    ]
  }

  /**
   * Replace the boundaries just loaded with their Dorling circles, when
   * `geo.layout` asks for them.
   *
   * Runs after the real geometry has been ingested and fitted, because that
   * fit is what places the circles: each is seeded where its region's label
   * would sit, inside the box the geography view framed, so at the size the map
   * opened at the circles land on the pixels the geography covered. The circles
   * then go through ingest as a layout like any other, on the identity
   * projection with `meta.layout`, so every rule that already keys on a layout
   * (projection and fit stand down, tiles stand down, the morph pairs regions
   * by region set, the licence gate) applies with nothing added for them.
   *
   * A `geo.map` that already names a layout is drawn as that layout. Resolving
   * the pack it is a layout of instead would quietly rewrite what the caller
   * asked for, so `_layoutNotes` says so and nothing is replaced.
   *
   * @param cold Solve from the seeds alone, never from the circles on screen:
   *   for a story scene, which has to land on the packing a map opened on it
   *   draws, whichever scene the reader arrived from.
   */
  private _applyDorling(cold = false): void {
    const layout = dorlingLayout(this.config.geo?.layout)
    if (!layout || !this.geo || !this.viewport.path || this.mapMeta?.layout) {
      this._dorling = null
      return
    }
    const started = now()
    const seeding = this._seedDorling()
    if (!seeding) {
      this._dorling = null
      return
    }
    // Warm from the last solve when it was made on the same seeds and the same
    // circles, which is what keeps a circle where the reader last saw it.
    const previous = cold ? null : this._dorling
    const warm =
      previous &&
      previous.seeding.seedKey === seeding.seedKey &&
      previous.seeding.keys.length === seeding.keys.length &&
      previous.seeding.keys.every((key, i) => key === seeding.keys[i])
        ? previous
        : null
    this._placeDorling(layout, seeding, this._dorlingSizes(layout, seeding), warm, started)
  }

  /**
   * Solve the circles again when what sizes them has changed, warm from where
   * they are, and swap them in. For the updates that leave the geography alone:
   * new data through `updateSeries`, a new gap or size option, a responsive
   * rule. Nothing happens when the sizes come out the same, which is every
   * update that only recolours, so a colour change never moves a circle.
   *
   * @param cold Solve from the seeds rather than warm, for a story scene (see
   *   `_applyDorling`). The circles still morph from where they were, since
   *   the shapes on screen are captured apart from the solve.
   * @returns Null when the circles stayed as they were. Otherwise the shapes
   *   that were on screen, captured before the swap and before any morph in
   *   flight was landed, for the caller to morph from once it has drawn.
   */
  private _syncDorling(cold = false): { from: Map<string, string> | null } | null {
    const layout = dorlingLayout(this.config.geo?.layout)
    const state = this._drawsDorling() ? this._dorling : null
    if (!layout || !state) return null
    const started = now()
    const sizing = this._dorlingSizes(layout, state.seeding)
    const gap = layout.gap ?? dorlingGap(state.seeding.keys.length)
    if (
      dorlingSizeKey(layout) === state.sizeKey &&
      gap === state.gap &&
      sizing.values.every((value, i) => value === state.values[i])
    ) {
      // What the size is called can still have changed (a `name`, or the
      // series it is named after), and that is words in the legend and the
      // accessible text, not geometry.
      state.name = sizing.name
      state.field = sizing.field
      return null
    }
    // A morph in flight holds the paths it is writing, and would go on writing
    // its old targets over the new circles.
    const from = this._landMorph()
    this._placeDorling(layout, state.seeding, sizing, cold ? null : state, started)
    return { from }
  }

  /**
   * Where each region's circle starts from, in the solve plane, or null when
   * the geography gives nowhere to put any.
   *
   * Taken from the live view, which has just been fitted to the real
   * boundaries (see `_applyDorling`).
   */
  private _seedDorling(): DorlingSeeding | null {
    const geo = this.geo as NormalizedGeo
    const baseMeta = this.mapMeta
    const setId = this._regionSetId()
    const target = this._fitTarget ?? geo.collection
    const notes: string[] = []

    // A globe shows half the regions at a time and frames the sphere, neither of
    // which is a picture circles can be placed on. The rule is that a Dorling
    // places exactly the regions the flat view of the same map would, so the
    // seeds come from that flat view: the pack's own flat projection, or Equal
    // Earth.
    let view = this.viewport
    if (this.viewport.isGlobeView) {
      const recommended = baseMeta?.projection as ProjectionName | ProjectionSpec | undefined
      const recommendedName =
        typeof recommended === 'string' ? recommended : (recommended?.name ?? '')
      const flat = recommended && !isGlobe(recommendedName) ? recommended : 'equalEarth'
      view = new Viewport({ width: this.viewport.width, height: this.viewport.height })
      view.setProjection(flat)
      view.fit(target, (this.config.geo.view?.padding ?? 16) as Padding)
      notes.push(
        `geo.layout: a globe has no flat picture to place circles on, so this Dorling layout is placed ` +
          `as the "${view.projectionName}" projection draws the map.`,
      )
    }
    // Seeded on the ground, the plane the projection draws on before a tilt
    // tips it back. The circles are drawn through the tilt like everything
    // else on the ground, so seeds taken from the tilted picture were
    // shortened twice, and the circles sat above the regions they stand for.
    // The ground is also what keeps the seeds the same at every tilt, which is
    // why a change of tilt alone never seeds them again.
    const path = view.groundPath ?? view.path
    // The box the fit just framed, measured by the fit itself, as drawn.
    const frame = view.fittedFrame ?? view.frameBounds(target)
    if (!path || !frame) return null
    const box: [[number, number], [number, number]] = [
      view.toGround(frame[0]),
      view.toGround(frame[1]),
    ]

    // One circle per key. A pack can carry one region as several features
    // (New South Wales and Jervis Bay; Australia and its reef islands), and
    // circles for each would be the same region counted twice. Features with no
    // key at all have nothing to merge on, so each keeps a circle of its own.
    const groups: NormalizedFeature[][] = []
    const byKey = new Map<string, NormalizedFeature[]>()
    for (const feature of geo.features) {
      const group = feature.key ? byKey.get(feature.key) : undefined
      if (group) {
        group.push(feature)
        continue
      }
      groups.push([feature])
      if (feature.key) byKey.set(feature.key, groups[groups.length - 1])
    }

    const seeds: DorlingSeed[] = []
    const regions: DorlingRegion[] = []
    for (const group of groups) {
      let area = 0
      let largest: NormalizedFeature | null = null
      let largestArea = -1
      for (const feature of group) {
        if (!feature.geometry) continue
        const measured = path.area(feature.geometry)
        if (!Number.isFinite(measured)) continue
        area += measured
        if (measured > largestArea) {
          largestArea = measured
          largest = feature
        }
      }
      // Where the region's label sits: the centroid of its largest part, not of
      // the whole geometry, which puts France in the Atlantic and Fiji halfway
      // round the world. On the live view that is the anchor `_buildViewport`
      // has just worked out, and taking it saves two more passes over every
      // boundary, which on a 10m pack through albersUsa is most of the cost.
      // No finite seed (a territory `albersUsa` does not draw) leaves the
      // region out, and `meta.layout.unplaced` names it.
      // The anchor is where the label is drawn, on the tilted map, and the
      // tilt is linear in y, so taking it back to the ground gives the
      // ground's own centroid.
      const drawn =
        largest && view === this.viewport ? this.anchors.get(largest.index)?.world : undefined
      const anchor = drawn ? view.toGround(drawn) : undefined
      const centroid =
        anchor ??
        (largest?.geometry && view !== this.viewport
          ? path.centroid(mainPart(path, largest.geometry))
          : [Number.NaN, Number.NaN])
      seeds.push({ x: centroid[0], y: centroid[1], area })
      const first = group[0]
      const raw = geo.collection.features[first.index] as { id?: string | number } | undefined
      regions.push({ key: first.key, id: raw?.id, properties: first.properties })
    }

    // The padding the fit kept around the box, which the geography view still
    // draws into: a region cut by the box's edge with its anchor in that band
    // keeps its circle.
    // Measured on the screen, so a band above or below is longer on the ground.
    const padding = (this.config.geo.view?.padding ?? 16) as Padding
    const [top, right, bottom, left] =
      typeof padding === 'number'
        ? [padding, padding, padding, padding]
        : [padding.top ?? 0, padding.right ?? 0, padding.bottom ?? 0, padding.left ?? 0]
    const margin: [number, number, number, number] = [
      top / view.tiltCos,
      right,
      bottom / view.tiltCos,
      left,
    ]
    const plane = dorlingPlane(seeds, [box[0][0], box[0][1], box[1][0], box[1][1]], margin)
    // The coverage note names them with the rest of `unplaced`; this says why,
    // because a region missing from a map that plainly has room for it reads
    // as a bug until the reader knows the box they asked for left it out.
    const outside = plane.outside.length
    if (outside) {
      notes.push(
        `geo.layout: ${outside} ${outside === 1 ? 'region lies' : 'regions lie'} outside the box ` +
          'the map is fitted to (geo.view.fit, or the bounds the map recommends), and the circles ' +
          `are packed inside that box, so ${outside === 1 ? 'it has' : 'they have'} no circle. ` +
          'Widen geo.view.fit to include them.',
      )
    }
    return {
      base: { id: this.mapId, meta: baseMeta, geo },
      setId,
      seedKey: this._seedKey(view, setId),
      fromGlobe: view !== this.viewport,
      groups,
      regions,
      plane,
      keys: plane.placed.map((index) => regions[index].key),
      notes,
    }
  }

  /**
   * What places a region on the geography's pixels: the region set, the
   * projection as asked for and as it turned out (turn included), and the
   * framing. Two views that agree on it put every region on the same pixel, so
   * seeds taken under one are seeds under the other, and a camera aimed at one
   * is aimed at the same places on the other.
   */
  private _seedKey(view: Viewport, setId: string | undefined): string {
    return JSON.stringify([
      setId ?? null,
      this.userOptions.geo?.projection ?? null,
      view.projectionName,
      view.rotation.map((angle) => Math.round(angle * 1000) / 1000),
      this.userOptions.geo?.view?.fit ?? null,
      this.config.geo.view?.padding ?? null,
    ])
  }

  /**
   * Size, pack and draw the circles from `seeding`, and put them on screen in
   * place of whatever geometry is there.
   *
   * @param warm The layout on screen, when the new solve should start from it:
   *   same seeds, same circles. Its largest radius is kept too while the size
   *   options are unchanged, so a circle whose number did not change keeps its
   *   size and only the ones that changed grow or shrink. Unless that solve had
   *   no positive size to scale by: a map drawn before its data arrives has a
   *   largest radius of zero, and keeping that pinned every circle to the
   *   floor for good.
   * @param started When the work began, for the debug note on a slow solve.
   */
  private _placeDorling(
    layout: DorlingLayout,
    seeding: DorlingSeeding,
    sizing: { values: (number | null)[]; name: string; field?: string },
    warm: DorlingState | null,
    started: number,
  ): void {
    const { regions, plane, keys, setId } = seeding
    const baseMeta = seeding.base.meta
    const geo = seeding.base.geo
    const notes = [...seeding.notes]
    const sizeKey = dorlingSizeKey(layout)
    const gap = layout.gap ?? dorlingGap(keys.length)

    const built = buildDorling({
      regions,
      plane,
      values: sizing.values,
      size: layout.size,
      gap,
      rMax:
        warm && warm.sizeKey === sizeKey && warm.solution.rMax > 0 ? warm.solution.rMax : undefined,
      from: warm ? warm.solution : null,
    })
    const { solution } = built

    const placed = keys.length
    if (placed && solution.missing === placed) {
      notes.push(
        `geo.layout: no region has a size value, so every circle is drawn at the smallest size. ` +
          `Set geo.layout.size.field to the field that holds it; it is read from the rows of the ` +
          `first region series, then from each region's properties.`,
      )
    } else if (solution.missing) {
      notes.push(
        `geo.layout: ${solution.missing} ${solution.missing === 1 ? 'region has' : 'regions have'} ` +
          'no size value, so ' +
          (solution.missing === 1 ? 'it is' : 'they are') +
          ' drawn at the smallest size.',
      )
    }
    if (solution.negative) {
      notes.push(
        `geo.layout: ${solution.negative} ${solution.negative === 1 ? 'region has' : 'regions have'} ` +
          'a negative size, which an area cannot show, so ' +
          (solution.negative === 1 ? 'it is' : 'they are') +
          ' drawn at the smallest size. Consider a diverging choropleth for values either side of zero.',
      )
    }
    const ms = now() - started
    if (solution.overlap > (gap * plane.s) / 2 + 1e-9) {
      notes.push(
        `geo.layout: the Dorling packing stopped after ${solution.passes} passes with circles still ` +
          'closer than the gap allows.',
      )
    }
    // Only when it is worth knowing: a county map, or a slow device. A state
    // map places its circles in a few milliseconds, most of them measuring the
    // boundaries' areas.
    if (ms >= 50) {
      notes.push(`geo.layout: placing ${placed} circles took ${Math.round(ms)} ms.`)
    }

    // What the circles answer to. `kind` is what tells them from a grid, and
    // `of` is the region set read before the swap, so a toggle from the
    // boundaries morphs into them. No `fixed`: unlike a grid, a Dorling of
    // counties is worth zooming into.
    const keyField = geo.keyField && geo.keyField !== '$id' ? geo.keyField : undefined
    const meta: MapMeta = {
      ...(baseMeta ?? {}),
      projection: 'identity',
      bounds: built.bounds,
      keyField: geo.keyField,
      // Labelled by key, as a hex layout is: most circles are far too small for
      // a name, and the key is what fits.
      labelField: keyField ?? baseMeta?.labelField,
      layout: { kind: 'dorling', of: setId, unplaced: built.unplaced.filter(Boolean) },
    }
    delete meta.fixed

    const sizes = new Map<string, number | null>()
    regions.forEach((region, i) => {
      if (region.key) sizes.set(region.key, sizing.values[i])
    })
    this._dorling = {
      seeding,
      sizeKey,
      gap,
      values: sizing.values,
      solution: { x: solution.x, y: solution.y, rMax: solution.rMax },
      scale: solution.scale,
      sizes,
      name: sizing.name,
      field: sizing.field,
      notes,
    }

    this.mapMeta = meta
    this.geo = this._ingest(built.collection, meta)
    this.labels?.destroy()
    this.annotations?.destroy()
    this._buildViewport()
  }

  /**
   * Each region's size value, in the order of `groups`, and what to call it.
   *
   * Read the way the size series reads its own value: the first region series
   * in `series`, visible or not, joined by its own `joinBy` and `fuzzyJoin`, and
   * the field from `size.field`, that series' `valueField`, then `'value'`. A
   * string field a row lacks is read off the region's properties, the fallback
   * `normalizeBy` already uses, so a pack carrying a population needs no data.
   * `normalizeBy` itself is not applied: a size is an amount.
   */
  private _dorlingSizes(
    layout: DorlingLayout,
    { base: { geo }, groups }: DorlingSeeding,
  ): { values: (number | null)[]; name: string; field?: string } {
    const series = this.config.series.find(
      (s) => s.type === 'choropleth' || s.type === 'pixel' || s.type === undefined,
    ) as
      | {
          name?: string
          data?: readonly unknown[]
          joinBy?: JoinSpec
          fuzzyJoin?: boolean
          valueField?: string | ((datum: unknown) => number | null | undefined)
        }
      | undefined
    const join = series
      ? resolveJoin({
          features: geo.features,
          data: series.data ?? [],
          joinBy: series.joinBy,
          geoKeyField: geo.keyField,
          fuzzy: !!series.fuzzyJoin,
        })
      : null
    const field = layout.size.field ?? series?.valueField ?? 'value'

    const values = groups.map((group) => {
      let row: unknown
      if (join) {
        for (const feature of group) {
          row = join.byFeatureIndex.get(feature.index)
          if (row != null) break
        }
      }
      const properties = group[0].properties
      if (typeof field === 'function') return readNumber(row ?? properties, field)
      return (row == null ? null : readNumber(row, field)) ?? readNumber(properties, field)
    })

    const name =
      layout.name ??
      (typeof layout.size.field === 'string' ? layout.size.field : undefined) ??
      (layout.size.field == null ? series?.name : undefined) ??
      this._text.dorling.size
    return { values, name, field: typeof field === 'string' ? field : undefined }
  }

  /**
   * The debug notes `geo.layout` has for the map as it is now. Read on every
   * build of the series, which is the point at which every other note is
   * gathered afresh.
   */
  private _layoutNotes(): string[] {
    const notes = this._layoutCoverage()
    if (!dorlingLayout(this.config.geo?.layout)) return notes
    const drawn = this.mapMeta?.layout as { kind?: string } | undefined
    if (drawn?.kind === 'dorling') {
      return [...notes, ...(this._dorling?.notes ?? []), ...this._dorlingPointNotes()]
    }
    if (drawn) {
      notes.push(
        `geo.layout: 'dorling' was not applied, because geo.map "${String(this.config.geo.map)}" ` +
          'already names a layout, which is drawn as it is. Name its boundary pack in geo.map to ' +
          'draw the regions as circles.',
      )
    }
    return notes
  }

  /**
   * The note for series placed by longitude and latitude, which a Dorling
   * layout has no place for. Read from the series as they are now rather than
   * kept with the solve, because `updateSeries` can add or drop such a series
   * without changing a single size.
   */
  private _dorlingPointNotes(): string[] {
    const points = this.config.series.some(
      (s) =>
        s.type === 'marker' ||
        s.type === 'arc' ||
        s.type === 'line' ||
        s.type === 'hexbin' ||
        (s.type === 'bubble' &&
          (s.data ?? []).some((row) => {
            const r = row as { lon?: unknown; lng?: unknown; lat?: unknown } | null
            return !!r && typeof r.lat === 'number'
          })),
    )
    return points
      ? [
          'geo.layout: points, routes and bubbles placed by longitude and latitude have no place on ' +
            'a Dorling layout, which is drawn on its own plane, so they are drawn where that plane ' +
            'puts their coordinates. Bubbles joined to regions sit on their circles.',
        ]
      : []
  }

  /**
   * What a Dorling circle measures and how big it is drawn, for the tooltip,
   * the keyboard and the data table. Null on any other map.
   */
  private _dorlingSize(key: string): { label: string; value: number | null } | null {
    const state = this._drawsDorling() ? this._dorling : null
    if (!state || !state.sizes.has(key)) return null
    return { label: state.name, value: state.sizes.get(key) ?? null }
  }

  /** The size row a region's default tooltip carries under a Dorling layout. */
  private _tooltipSize(
    mark: ResolvedMark,
  ): { label: string; value: number | null; field?: string; only?: boolean } | undefined {
    if (!mark.feature) return undefined
    const size = this._dorlingSize(mark.feature.key)
    if (!size) return undefined
    return { ...size, field: this._dorling?.field, only: mark.series instanceof BaseFeatures }
  }

  /**
   * Whether the geometry on screen is the Dorling layout `_dorling` describes.
   * A drill below it draws real boundaries with the state still held for the
   * way back up, and those boundaries have no sizes to report.
   */
  private _drawsDorling(): boolean {
    return (
      !!this._dorling && (this.mapMeta?.layout as { kind?: string } | undefined)?.kind === 'dorling'
    )
  }

  /**
   * `geo.map`, redirected to a grid layout when `geo.layout` asks for one.
   *
   * Resolved here rather than by teaching `resolveMap` about layouts, because
   * `geo.map` stays the thing the caller wrote: drilldown compares against it,
   * `updateOptions` diffs it, and rewriting it in place would make a layout
   * sticky in ways the caller never asked for.
   */
  private _mapSource(): MapSource {
    const { map, layout } = this.config.geo
    return this._sourceFor(map as MapSource, layout)
  }

  /**
   * `map` drawn in `layout`: the one place a layout turns into geometry, which
   * `geo.layout` and a story scene's `layout` both go through.
   */
  private _sourceFor(map: MapSource, layout: LayoutOption | undefined): MapSource {
    const kind = layoutKind(layout)
    // A Dorling layout is computed from the real boundaries once they are
    // loaded (see `_applyDorling`), so the boundaries are what to load.
    if (!kind || kind === 'dorling' || typeof map !== 'string') return map

    const id = layoutIdFor(map, kind)
    if (id) return id

    // Falling back to real boundaries here would draw a perfectly good map that
    // silently is not the one that was asked for, which is the worst outcome.
    const available = geoLayouts().map((l) => `"${l.of}"`)
    throw new Error(
      `ApexMaps: no "${kind}" layout exists for map "${map}". ` +
        (available.length
          ? `Layouts are available for ${available.join(', ')}. `
          : 'No layouts are registered. ') +
        'Author one with ApexMaps.registerLayout(id, { keyField, cells }), use ' +
        "geo.layout: 'dorling', which works on any map, or drop geo.layout to draw real boundaries.",
    )
  }

  /**
   * @param meta Provenance for the geometry being ingested. Defaults to the
   *   current map's, and is passed explicitly while drilling, where the child
   *   pack's recommended key is not yet the instance's.
   */
  private _ingest(data: GeoInput, meta: MapMeta | undefined = this.mapMeta): NormalizedGeo {
    return normalizeGeo(data, {
      // A catalogue pack states its own recommended key, and it is right more
      // often than generic detection can be: an admin-1 pack carries `adm0_a3`
      // (the *country* code, identical for all 47 Japanese prefectures) which
      // scores higher than the correct `iso_3166_2` in any fixed candidate order.
      // Explicit config still wins.
      keyField: this.config.geo.keyField ?? (meta?.keyField as string | undefined),
      nameField: this.config.geo.nameField,
      object: this.config.geo.object,
      repairWinding: this.config.geo.repairWinding,
    })
  }

  private _mountShell(): void {
    // The stylesheet goes into the root the map renders in (the document head,
    // or its shadow root, which a head stylesheet never reaches), once per
    // root. The last map destroyed in that root removes it.
    if (!this._releaseCss) this._releaseCss = injectStyle(this.element, 'apexmaps-styles', css)
    // Each module's sheet follows the core sheet, in the same root.
    for (const [name, module] of this._attached) this._injectModuleCss(name, module)
    this.element.classList.add('apexmaps')
    this._applyTheme()
    this._applyStateVars()

    this.plot = html('div', { class: 'apexmaps-plot' })
    this.element.appendChild(this.plot)

    this.legend = new Legend({
      container: this.element,
      options: this.config.legend,
      onToggle: (classIndex, muted, seriesIndex) =>
        this._onLegendToggle(classIndex, seriesIndex, muted),
    })
    this.tooltip = new Tooltip({
      container: this.plot,
      options: this.config.tooltip,
    })
    this.tooltip.mount()

    this.breadcrumb = new Breadcrumb({
      container: this.element,
      onSelect: (up) => void this.drillUp(up),
    })

    // Over the plot rather than in the container's flow, which is the one place a
    // zoom control belongs: it acts on the view, so it has to sit on the view. The
    // corner it takes is a handful of pixels of ocean, and `_zoomControlsOptions`
    // lets a caller move it to another corner or take it away.
    this.zoomControls = new ZoomControls({
      container: this.plot,
      options: this._zoomControlsOptions(),
      labels: this._text.zoomControls,
      onStep: (direction) => this._zoomStep(direction),
      onReset: () => void this.resetView(),
    })

    this.a11y = new A11y({
      container: this.element,
      options: this.config.a11y,
      access: () => ({
        describe: (stop) =>
          stop.kind === 'feature' ? this._describeFeature(stop.feature) : this._describeItem(stop),
        focus: (stop) =>
          stop.kind === 'feature' ? this._focusFeature(stop.feature) : this._focusItem(stop),
        select: (stop) =>
          stop.kind === 'feature' ? this._activateFeature(stop.feature) : this._activateItem(stop),
      }),
    })
  }

  private _measure(): void {
    // Responsive overrides resolve first, against the container, so a legend
    // position or a label threshold can differ on mobile and the plot below is
    // sized for the legend the rules chose, not the one the last measure had.
    this.config = this._resolveConfig(true)
    // On its new side before anything is read off the page: a top or bottom row
    // is measured in the column the root lays it out in.
    this._applyLegendLayout()
    const { width, height } = this._plotSize()

    this.viewport.resize(width, height)
    if (this.plot) {
      this.plot.style.width = `${width}px`
      this.plot.style.height = `${height}px`
    }
    // A flex item's or a `1fr` grid track's minimum width is its content's, and
    // that is the pixel plot from the last measure, so a fluid map could grow
    // with its container but never shrink again (see `ApexMaps.css`). Only a
    // width that is a share of the container lets go of it: a fixed one keeps
    // its minimum, as any fixed-size content does.
    const fluidWidth = this.config.chart.width
    this.element.classList.toggle(
      'apexmaps--fluid-width',
      typeof fluidWidth === 'string' && fluidWidth.includes('%'),
    )
  }

  /**
   * The options with the `responsive` rules for the current width merged in.
   *
   * Only a measure matches the rules afresh. Any other update (new data, a new
   * colour) reuses the width the last measure matched, so it resolves the same
   * rules the plot on screen was sized for, rather than rules for a width the
   * map has not been laid out at yet. An update that changes the size relayouts,
   * and that measures.
   *
   * A story scene's overlay goes on last, and the config without it is kept as
   * `_baseConfig`, so every caller of this refreshes both.
   *
   * @param remeasure Match against the container as it is now.
   */
  private _resolveConfig(remeasure = false): ResolvedOptions {
    const base = buildConfig(this.userOptions)
    if (remeasure) this._matchedWidth = this._breakpointWidth(base)
    this._baseConfig = applyResponsive(base, this._matchedWidth)
    return applySceneOverlay(this._baseConfig, this._sceneOverlay)
  }

  /**
   * The width `responsive` breakpoints are matched against: `chart.width` as
   * the page set it, resolved against the whole container, before a side
   * legend takes its column out.
   *
   * It has to be a width no rule can change. The plot's width is what is left
   * beside a side legend, and a side legend is what rules set, so matched
   * against the plot a rule decided the width it was matched on. With the
   * phone (560, legend at the bottom) and tablet (900, legend at the side)
   * pair, a 700px container put the legend at the side, the 520px plot beside
   * it matched the phone rule, which put the legend back underneath, where the
   * 700px plot matched only the tablet rule again: a relayout loop the
   * ResizeObserver kept turning about 120 times a second. Read from the options
   * without the rules for the same reason, since a rule can set `chart.width`
   * too. For a percentage width this is the container's width; a width in
   * pixels is the map's own, so it keeps matching as it always has.
   */
  private _breakpointWidth(base: ResolvedOptions): number {
    // The room `_plotSize` starts from, before it takes any legend column out.
    const room = Math.max(1, this.element.getBoundingClientRect().width || 0)
    return Math.max(1, Math.floor(this._chartSize('width', room, 600, base.chart.width)))
  }

  /**
   * The plot's whole-pixel size in the container as it is now.
   *
   * A legend down the side takes its column out of the container before the
   * plot is sized. Measuring the container and then putting a legend beside
   * the plot is how a map ends up wider than the element it was given.
   *
   * Floored, not rounded: in a 600.5px row a side legend leaves 420.5px, and a
   * 421px plot beside it overflows the row by half a pixel, which the root's
   * `flex-wrap` answers by moving the legend onto a line of its own.
   */
  private _plotSize(): { width: number; height: number } {
    const rect = this.element.getBoundingClientRect()
    const available = Math.max(1, (rect.width || 0) - this._reservedLegendWidth())
    // Rounded to a thousandth first: layout units are fractions of a pixel, and
    // subtracting them in floating point can land a hair under a whole number,
    // which the floor below would turn into a pixel off the plot on every pass.
    const room = Math.max(
      0,
      Math.round(((rect.height || 0) - this._reservedHeight()) * 1000) / 1000,
    )
    return {
      width: Math.max(1, Math.floor(this._chartSize('width', available, 600))),
      height: Math.max(1, Math.floor(this._chartSize('height', room, 400))),
    }
  }

  /**
   * `chart.width` or `chart.height` in pixels, given the room the container
   * leaves for the plot along that axis.
   *
   * A unit only the browser can resolve (`vh`, `rem`, `calc()`) is laid out in a
   * probe inside the container, so an `em` means the map's own font size and a
   * percentage inside `calc()` is a share of `room`, as a bare one is.
   */
  private _chartSize(
    axis: 'width' | 'height',
    room: number,
    fallback: number,
    value = this.config.chart[axis],
  ): number {
    return resolveSize(value, room, fallback, (css) => {
      const size = measureLength(this.element, axis, css, room)
      // NaN is the browser refusing the value outright. A size that is CSS but
      // measures 0 is a container with no box yet (a hidden tab), which a later
      // resize sorts out, so that one is not worth a warning.
      if (Number.isNaN(size) && !this._warnedSize.has(axis) && this._isDebug()) {
        this._warnedSize.add(axis)
        console.warn(
          `ApexMaps: chart.${axis} "${css}" is not a CSS length the browser can lay out, so the ` +
            `plot uses the default ${axis} of ${fallback}px. Use a number of pixels or a CSS length ` +
            `such as '100%', '50vh' or 'calc(100vh - 80px)'.`,
        )
      }
      return size
    })
  }

  /**
   * Height the rows above and below the plot take from the container: the
   * breadcrumb, and a legend at the top or bottom. A side legend takes width
   * instead (see `_reservedLegendWidth`).
   *
   * Only a percentage height is a share of what is left, because only a
   * percentage is a share of the container at all; a length in any other unit
   * is the plot's own. A `'100%'` map used to take the whole container for the
   * plot and put the legend row after it, past the edge of a fixed-height card.
   *
   * Read from the DOM, so a legend that has not drawn yet takes no room. That
   * is why `render` measures once more after its first draw.
   */
  private _reservedHeight(): number {
    const { chart, legend } = this.config
    if (typeof chart.height !== 'string' || !chart.height.includes('%')) return 0
    const side = legend.position === 'left' || legend.position === 'right'
    const legendRow = legend.show === false || side ? null : this.legend?.el
    return (
      outerHeight(this.element.querySelector(':scope > .apexmaps-breadcrumb')) +
      outerHeight(legendRow)
    )
  }

  /**
   * Measure again now that the legend has drawn, if its row changed the plot's
   * height.
   *
   * The first measure runs before the legend has anything in it (its rows come
   * from the scales, and a hexbin's scale exists only once its lattice has been
   * drawn), so a percentage height is first worked out as if the legend took
   * no room. Done here, before the first paint and the entrance, rather than left
   * to the resize path: the map never shows at a size it is about to leave, and
   * nothing emits `resized` for a size the reader never saw.
   */
  private _fitDrawnLegend(): void {
    if (this._plotSize().height === this.viewport.height) return
    // The second draw would repeat the first one's notes word for word.
    const warnings = this.warnings.length
    this._measure()
    this.labels?.destroy()
    this.annotations?.destroy()
    this._buildViewport()
    this._reprojectSeries()
    this._draw()
    this.warnings.length = warnings
  }

  /**
   * Relayout if the rows above and below the plot no longer leave it the height
   * it has. For the updates that draw without measuring: a legend shown or
   * hidden, a breadcrumb gone with the drill trail, or new data that gives the
   * legend a second line. Only a percentage height is a share of what those
   * rows leave (see `_reservedHeight`), so any other map skips the read.
   */
  private _reconcileHeight(): void {
    const { height } = this.config.chart
    if (!this.rendered || typeof height !== 'string' || !height.includes('%')) return
    if (this._plotSize().height === this.viewport.height) return
    // The draw just done has said everything the redraw would say again.
    const warnings = this.warnings.length
    this._relayout()
    this.warnings.length = warnings
  }

  /** Column width a left or right legend claims, and zero for top or bottom. */
  private _reservedLegendWidth(): number {
    return reservedLegendWidth(this.config.legend)
  }

  /**
   * Tell the root which side the legend is on.
   *
   * The root is the layout container (see `ApexMaps.css`), so the position is a
   * class on it rather than a DOM move: the legend keeps its place in the tab
   * order and its element identity through a position change, and `updateOptions`
   * can flip a legend from bottom to left without a re-render.
   */
  private _applyLegendLayout(): void {
    const legend = this.config.legend
    const position = legend.show === false ? null : legend.position || 'bottom'
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      this.element.classList.toggle(`apexmaps--legend-${side}`, side === position)
    }
    this.element.style.setProperty(
      '--apexmaps-legend-width',
      `${Math.max(60, legend.width ?? DEFAULT_LEGEND_WIDTH)}px`,
    )
  }

  /**
   * @param keepRotation Restore a spin the reader had applied. Passed by the
   *   resize path only: a *projection* change is a new starting point and takes
   *   the rotation the new spec asked for.
   */
  private _buildViewport(keepRotation?: Rotation): void {
    if (!this.geo) return
    const { geo } = this.config

    // A pack can recommend how it is meant to be seen, and for several packs the
    // generic default is unusable rather than merely suboptimal: NUTS geometry
    // includes Guadeloupe and Réunion, so fitting its extent shrinks Europe to a
    // speck, and Alaska's Aleutians cross the antimeridian, so the United States
    // fills the whole width of the world. Both are cartography decisions that
    // belong with the geometry, not with every caller.
    //
    // Checked against `userOptions`, not the resolved config, because the resolved
    // config always carries the global defaults and cannot say whether the caller
    // asked for them.
    const asked = this.userOptions.geo ?? {}
    const recommended = (this.mapMeta ?? {}) as {
      projection?: ProjectionName | ProjectionSpec
      bounds?: [number, number, number, number]
    }

    // A grid layout is a diagram, not geography: its coordinates are cells on a
    // plane, so a projection and a lon/lat fit box describe something it does
    // not have. Both are written for the geography view (a north-up conic, a box
    // round the main islands) and applied to a hex grid they flip it or frame
    // empty space, so while a layout is drawn its own recommendation wins over
    // the caller's. Nothing is overwritten: the caller's options stay in
    // `userOptions` and take effect again the moment the layout is switched off.
    const grid = !!this.mapMeta?.layout
    const projection = this._drawnProjection()
    this.viewport.setProjection(projection)
    // Before the fit, which sizes the ground for the tilt it will be seen at.
    this.viewport.setTilt(this._resolveTilt())
    this._builtTiltView = this._tiltViewKey()
    // What `resetView` returns a spun globe to. Read after `setProjection`, so it
    // reflects what the projection actually took rather than what the spec said.
    // A resize keeps the one the map opened at, which `_turnToward` may have
    // chosen and a resize does not choose again.
    if (!keepRotation) this._initialRotation = this.viewport.rotation
    // A resize fits under the rotation the map opened at, not the reader's
    // spin, and puts the spin back afterwards. The fit is what the identity
    // camera shows, and the identity camera is what `resetView` returns to, so
    // a fit made under the spin framed some other view of the sphere and reset
    // after a resize landed the data off screen. It is also the only fit that
    // is sure to find the data: spun away from it, a globe clips it all and the
    // fit has nothing to measure. The reader's view survives either way,
    // because `_relayout` re-centres the camera on where they were.
    if (keepRotation) this.viewport.setRotation(this._initialRotation)

    const fit = grid
      ? (recommended.bounds ?? 'data')
      : (asked.view?.fit ?? recommended.bounds ?? geo.view?.fit ?? 'data')
    const padding = (geo.view?.padding ?? 16) as Padding
    const target =
      fit === 'world'
        ? { type: 'Sphere' as const }
        : Array.isArray(fit) && fit.length === 4
          ? bboxToPolygon(fit)
          : this.geo.collection
    if (!keepRotation && fit !== 'world') this._turnToward(target, projection, fit)
    this._fitTarget = target
    this._fitWithHeadroom(target, padding)
    if (keepRotation) this.viewport.setRotation(keepRotation)

    this._rebuildAnchors()

    if (!this.renderer) {
      this.renderer = new SvgRenderer({ viewport: this.viewport })
      this.renderer.mount(this.plot as HTMLElement, {
        width: this.viewport.width,
        height: this.viewport.height,
        background: this.config.chart.background,
        fontFamily: this.config.chart.fontFamily,
      })
    } else {
      this.renderer.resize(this.viewport.width, this.viewport.height)
    }

    if (!this.tiles && this.renderer.tileLayer) {
      this.tiles = new TileLayer({
        layer: this.renderer.tileLayer,
        viewport: this.viewport,
        onVisibility: (visible) => {
          // The basemap under a point map gives way to the streets (see the
          // stylesheet), and the provider's credit shows only while they do.
          this.element.classList.toggle('apexmaps--tiles', visible)
          this._drawAttribution()
        },
      })
    }

    if (!this.camera) {
      this.camera = new Camera({
        viewport: this.viewport,
        onChange: () => this._onCameraChange(),
        // Redraws in the same frame rather than the next one. A camera move is
        // already driven by `requestAnimationFrame`, so there is no burst to
        // coalesce, and deferring would leave the affine transform one frame
        // ahead of the geometry it is transforming.
        onRotate: () => this._onRotate(true),
        options: {
          minZoom: this.config.interaction.zoom?.min ?? 0.8,
          maxZoom: this.config.interaction.zoom?.max ?? 4096,
        },
      })
    }

    this.labels = new Labels({
      renderer: this.renderer,
      viewport: this.viewport,
      options: this.config.dataLabels,
    })

    // Rebuilt alongside the label engine, because both hold projected anchors
    // and `_buildViewport` is exactly the point at which those stop being valid.
    this.annotations = new Annotations({
      renderer: this.renderer,
      viewport: this.viewport,
      options: this.config.annotations,
      filter: this._annotationFilter,
      fadeMs: () => this._markAnimationMs(),
      access: {
        // The same anchors labels use, so an annotation and the label for the
        // feature it points at agree about where that feature is.
        anchorFor: (key) => {
          const feature = this.geo?.features.find((f) => f.key === key)
          return feature ? this.anchors.get(feature.index)?.world : undefined
        },
        featureFor: (key) => this.geo?.features.find((f) => f.key === key),
      },
    })
  }

  /**
   * The projection the map is drawn in: the caller's, then the pack's
   * recommendation, then Equal Earth. While a grid layout is drawn, its own
   * recommendation wins (see `_buildViewport`).
   *
   * @param meta The geometry's provenance. Defaults to the drawn map's.
   */
  private _drawnProjection(
    meta: MapMeta | undefined = this.mapMeta,
  ): ProjectionName | ProjectionSpec {
    const recommended = (meta ?? {}) as { projection?: ProjectionName | ProjectionSpec }
    if (meta?.layout) return recommended.projection ?? 'identity'
    const asked = this.userOptions.geo ?? {}
    return asked.projection ?? recommended.projection ?? this.config.geo.projection ?? 'equalEarth'
  }

  /**
   * Say why a tilt that was asked for is not the one drawn. With the series'
   * warnings rather than the viewport's, because every update that rebuilds
   * the series clears the list, and the reason still holds after it.
   */
  private _warnTilt(): void {
    const asked = this.config.geo?.view?.tilt
    if (asked == null || asked === 'auto') return
    if (typeof asked !== 'number' || !Number.isFinite(asked)) {
      this.warnings.push(
        `geo.view.tilt ${String(asked)} is not a number of degrees; drawing untilted`,
      )
      return
    }
    if (!(asked > 0)) return
    const projection = this._drawnProjection()
    const name = typeof projection === 'string' ? projection : (projection?.name ?? '')
    if (isGlobe(name)) {
      this.warnings.push(
        'geo.view.tilt does not apply to a globe, which is already seen from the side; drawing untilted',
      )
    } else if (this.config.geo?.tiles?.url) {
      this.warnings.push(
        'geo.view.tilt is not available with geo.tiles: a tile is an image of the ground seen from straight above, and tipping it back would need tiles the server does not have. Drawing untilted',
      )
    } else if (asked > MAX_TILT) {
      this.warnings.push(
        `geo.view.tilt ${asked} is past ${MAX_TILT} degrees, where the ground is too foreshortened to read; drawing at ${MAX_TILT}`,
      )
    }
  }

  /**
   * The tilt the map is drawn at, from the options alone: `geo.view.tilt` as a
   * number, or for `'auto'` (the default) 35 degrees when a pixel series has
   * height and 0 otherwise. A globe and a tile underlay draw untilted, and
   * `_warnTilt` says why when a tilt was asked for.
   *
   * Read from the options rather than the drawn map so the licence gate, which
   * has to be recomputable from the config, gives the same answer as the draw.
   */
  private _resolveTilt(
    meta: MapMeta | undefined = this.mapMeta,
    series: readonly Series[] = this.config.series ?? [],
  ): number {
    const asked = this.config.geo?.view?.tilt
    if (this._onGlobe(meta) || this.config.geo?.tiles?.url) return 0
    if (typeof asked === 'number') {
      return Number.isFinite(asked) ? Math.max(0, Math.min(MAX_TILT, asked)) : 0
    }
    return series.some((s) => wantsColumns(s as never)) ? DEFAULT_TILT : 0
  }

  /** Whether the options draw the map on a globe, read from the options alone. */
  private _onGlobe(meta: MapMeta | undefined = this.mapMeta): boolean {
    const projection = this._drawnProjection(meta)
    return isGlobe(typeof projection === 'string' ? projection : (projection?.name ?? ''))
  }

  /**
   * Everything the viewport's tilt and headroom are worked out from. When an
   * update leaves this alone the map stays exactly where it is; when it changes
   * (height switched on, a tilt set, a taller range) the map refits.
   */
  private _tiltViewKey(): string {
    const globe = this._onGlobe()
    const columns = (this.config.series ?? []).map((s, i) => {
      if (
        s.visible !== false &&
        ((s.type === 'spike' && s.direction === 'radial') ||
          (globe && s.type === 'pixel' && !!heightOptionsOf(s)))
      ) {
        return `${i}|radial|${JSON.stringify(heightOptionsOf(s as never)?.range ?? null)}`
      }
      if (!wantsColumns(s as never)) return ''
      const p = s as PixelSeriesOptions
      const h = typeof p.height === 'object' ? p.height : {}
      return `${i}|${JSON.stringify(h.range ?? null)}|${p.spacing}|${p.shape}|${p.lattice}`
    })
    return `${this._resolveTilt()}|${columns.join(';')}`
  }

  /**
   * How much room a globe's radial marks need past the limb: the largest
   * explicit tallest, in pixels, and the largest automatic one, as a share of
   * the radius. Null when nothing stands radially off it. Spikes standing up
   * the screen ask for none, as bubbles do not.
   */
  private _radialHeadroom(): { px: number; share: number } | null {
    let px = 0
    let share = 0
    let any = false
    // An explicit tallest is held to the same limit the series draw at, or a
    // range taller than the plot would squeeze the globe to a point.
    const limit = radialRoomLimit(this.viewport)
    for (const s of this.config.series ?? []) {
      if (s.visible === false) continue
      let range: [number, number] | undefined
      if (s.type === 'spike' && s.direction === 'radial') range = s.height?.range
      // Whatever its grid: a globe draws a screen grid on the geo grid, so its
      // dots stand off the globe as spikes all the same.
      else if (s.type === 'pixel' && heightOptionsOf(s)) range = heightOptionsOf(s)?.range
      else continue
      any = true
      if (range && Number.isFinite(range[1]) && range[1] >= 0) {
        px = Math.max(px, Math.min(range[1], limit))
      } else share = RADIAL_CAP_SHARE
    }
    return any ? { px, share } : null
  }

  /**
   * Fit the projection, leaving room above a tilted ground for the tallest
   * column, and record each series' tallest column.
   *
   * The automatic tallest column is eight lattice rows as seen on screen, and
   * the rows' size depends on the fit it is making room in, so the fit runs
   * twice when it has to: once with room for the largest the automatic height
   * can be, then with room for what it came to. The second fit can only be
   * larger, with taller rows, so the height measured after the first always
   * fits inside it, and that is the height the columns are drawn at.
   */
  private _fitWithHeadroom(target: unknown, padding: Padding): void {
    const geo = this.geo
    this._heightCaps = new Map()
    // A globe whose marks stand radially off it leaves room round the disc for
    // the tallest of them, which stands its whole length where it meets the
    // limb: a globe filling the plot would have those cut off by the plot's
    // edge, which is exactly where they show. The automatic tallest is a share
    // of the radius, so the shrink is worked out from the first fit, in one go.
    const radial = this.viewport.isGlobeView ? this._radialHeadroom() : null
    if (radial) {
      this.viewport.fit(target, padding)
      const r = this.viewport.projection?.scale() ?? 0
      // Held to the limit the series hold their tallest to: a globe fitted to a
      // region can have a radius many times the plot, and a share of that
      // would leave no room for the globe at all.
      const room = Math.min(
        radialRoomLimit(this.viewport),
        Math.max(radial.px, (r * radial.share) / (1 + radial.share)),
      )
      if (room > 0.5) this.viewport.fit(target, growPadding(padding, room))
      return
    }
    const pixels = (this.config.series ?? [])
      .map((s, i) => [s, i] as const)
      .filter(([s]) => wantsColumns(s as never)) as (readonly [PixelSeriesOptions, number])[]
    if (!geo || !(this.viewport.tilt > 0) || !pixels.length) {
      this.viewport.fit(target, padding)
      return
    }
    const measure = () => {
      let tallest = 0
      for (const [series, i] of pixels) {
        const cap = pixelHeightCap(this.viewport, series, geo) ?? 0
        this._heightCaps.set(i, cap)
        tallest = Math.max(tallest, cap)
      }
      return tallest
    }
    const shorter = Math.min(this.viewport.width, this.viewport.height)
    const explicit = pixels.every(([s]) => {
      const range = typeof s.height === 'object' ? s.height.range : undefined
      return !!range && Number.isFinite(range[1])
    })
    const first = explicit ? measure() : Math.max(CAP_SHARE * shorter, measure())
    this.viewport.fit(target, padding, first)
    if (explicit) return
    const room = measure()
    if (Math.abs(room - first) > 0.5) this.viewport.fit(target, padding, room)
  }

  private _constructSeries(geo: NormalizedGeo): void {
    // Switching on `cfg.type` directly is what lets TypeScript narrow the
    // discriminated union: hoisting it into a variable first would erase the
    // narrowing and each constructor would receive the whole union.
    const theme = this._currentTheme()
    const palette = theme.series
    const featureTheme = {
      palette: this.config.theme?.palette,
      categorical: palette,
      nullColor: theme.noData,
    }
    this.config.series.forEach((built: Series, i: number) => {
      if (built.visible === false) return
      const cfg = this._themedSeries(built, i)

      switch (cfg.type) {
        case 'bubble':
          this.series.push(
            new BubbleSeries({
              config: cfg,
              geo,
              index: i,
              viewport: this.viewport,
              palette,
            }),
          )
          break
        case 'marker':
          this.series.push(
            new MarkerSeries({
              config: cfg,
              geo,
              index: i,
              viewport: this.viewport,
              palette,
            }),
          )
          break
        case 'arc':
          this.series.push(
            new ArcSeries({
              config: cfg,
              geo,
              index: i,
              viewport: this.viewport,
              palette,
            }),
          )
          break
        case 'line':
          this.series.push(
            new LineSeries({
              config: cfg,
              geo,
              index: i,
              viewport: this.viewport,
              palette,
            }),
          )
          break
        case 'spike':
          this.series.push(
            new SpikeSeries({
              config: cfg,
              geo,
              index: i,
              viewport: this.viewport,
              palette,
            }),
          )
          break
        case 'hexbin':
          this.series.push(
            new HexbinSeries({
              config: cfg,
              index: i,
              viewport: this.viewport,
            }),
          )
          break
        case 'pixel':
          this.series.push(
            new PixelSeries({
              config: cfg,
              geo,
              index: i,
              viewport: this.viewport,
              rotation: this.viewport.rotatable ? this._initialRotation : undefined,
              theme: featureTheme,
              dark: this._isDark(),
              noData: this.config.locale?.noData,
              heightCap: () => this._heightCaps.get(i),
            }),
          )
          break
        case 'choropleth':
        case undefined:
          this.series.push(
            new ChoroplethSeries({
              config: cfg,
              geo,
              index: i,
              theme: featureTheme,
              dark: this._isDark(),
              noData: this.config.locale?.noData,
            }),
          )
          break
        default:
          this.warnings.push(
            `unknown series type "${String((cfg as { type?: unknown }).type)}"; series ${i} was skipped`,
          )
      }
    })
  }

  private _buildSeries(): void {
    if (!this.geo) return
    // A touch hover stays up after its tap until the reader does something else
    // (see `_handleTouchPointer`), and a camera move is only one of those. New
    // data, a new map and a level entered without animating move no camera, yet
    // the mark it names may not exist in what is built next and its tooltip
    // quotes the old value. Every one of them rebuilds the series here. A mouse
    // hover needs nothing: the pointer is still over an element, and leaving it
    // says so.
    if (this._touchHover) this._clearHover()
    this._seriesDrawn = this._sceneOverlay?.series ?? null
    // Series ids are positional, so dropping a series shifts the next one into
    // its id. Tracking the kind too means a bubble replaced by an arc under the
    // same id has its stale marks cleared rather than left orphaned on screen.
    const previousKinds = new Map(this.renderTargets.map((s) => [s.id, s.kind]))
    // What each legend class of the outgoing series stood for, read before they
    // are replaced, so the reader's mutes can follow it (see `_restoreLegendMutes`).
    const previousClasses = new Map(this.series.map((s) => [s.index, legendClassesOf(s)]))
    this.series = []

    const geo = this.geo

    // Colours only the browser can read (names, `hsl()`, `var()`) resolve inside
    // the map's element, freshly for each build, so a token changed since the
    // last one is read again. Any it cannot resolve either are reported once.
    clearColorCache(this.element)
    const unresolved = new Set<string>()
    withColorScope(this.element, () => this._constructSeries(geo), unresolved)

    this._warnTilt()
    for (const s of this.series) this.warnings.push(...s.warnings)
    this.warnings.push(...this._layoutNotes())
    for (const c of unresolved) {
      this.warnings.push(
        `colour "${c}" could not be resolved; ramps, hover and label contrast use it as written`,
      )
    }

    // Render targets are the data series, or a single basemap pseudo-series when
    // there are none, so every downstream path (draw, hover, selection, tooltip)
    // has something to iterate and no branch for "no data yet".
    //
    // A basemap is also drawn underneath point-only series: bubbles floating in
    // the void with no coastline is not a map.
    const needsBasemap = !this.series.length || this.series.every((s) => s.kind !== 'features')

    const targets: AnySeries[] = []
    if (needsBasemap) {
      const first = this.config.series?.[0]
      const theme = this._currentTheme()
      targets.push(
        new BaseFeatures({
          config: {
            stroke: first
              ? (this._themedSeries(first, 0, theme.basemapOutline) as { stroke?: StrokeOptions })
                  .stroke
              : undefined,
            fill: this.config.geo?.fill || theme.basemap,
          },
          dark: theme.dark,
          outline: theme.basemapOutline,
        }),
      )
    }
    targets.push(...this.series)
    this.renderTargets = targets

    // Drop marks belonging to series that disappeared or changed type.
    const currentKinds = new Map(targets.map((s) => [s.id, s.kind]))
    for (const [id, kind] of previousKinds) {
      if (currentKinds.get(id) !== kind) {
        this.renderer?.clearSeries(id)
        // Endpoint dots are a separate synthetic series id.
        this.renderer?.clearSeries(`${id}-ends`)
      }
    }

    this._restoreLegendMutes(previousClasses)
  }

  /**
   * Carry the classes the reader switched off onto the series just built.
   *
   * The legend outlives a rebuild and keeps its muted classes, so its buttons
   * still say "hidden" after `updateSeries`, `updateOptions` or a drill. The
   * series are new instances with nothing muted, so without this the map
   * painted every class again under a legend saying otherwise, and the next
   * click on that button did the opposite of what it showed. Keeping the
   * reader's choice, rather than clearing the legend, is what suits a live
   * dashboard: a data poll every few seconds should not undo a click.
   *
   * A series that changed type, or is gone, takes its muted classes with it,
   * because class 2 of a bubble colour scale says nothing about class 2 of the
   * choropleth that replaced it. The type, not the kind: an arc and a line are
   * both drawn as paths, and their scales are no more related than those two.
   *
   * Classes that are categories (a marker's `colorBy`, any ordinal scale) are
   * carried by category, not by number. Categories are numbered in the order
   * the data first shows them, so a poll returning the same rows in another
   * order renumbers them, and restored by number the mute moved onto a
   * category the reader never touched: the map hid the one they left on and
   * showed the one they switched off. The legend's buttons are renumbered with
   * them. A class the new series cannot mute (a category that no longer
   * exists) is dropped from the legend too, so the two never disagree.
   *
   * While the legend is hidden the classes are carried but not applied: the
   * series are built with everything showing, and `_syncLegendMutePause` applies
   * them when the legend comes back.
   */
  private _restoreLegendMutes(previous: Map<number, LegendClasses>): void {
    // The series were just built with nothing muted, which is what a hidden
    // legend asks for, and is what a legend with no mutes has too.
    this._mutesPaused = this.config.legend?.show === false
    const muted = this.legend?.muted
    if (!muted?.size) return
    const byIndex = new Map(this.series.map((s) => [s.index, s]))
    for (const [index, classes] of muted) {
      const series = byIndex.get(index)
      const before = previous.get(index)
      const now = series && legendClassesOf(series)
      if (!series || !now || !before || before.type !== now.type) {
        muted.delete(index)
        continue
      }
      if (before.categories && now.categories) {
        const named = [...classes].map((i) => before.categories?.[i])
        classes.clear()
        for (const category of named) {
          const i = category == null ? -1 : now.categories.indexOf(category)
          if (i !== -1) classes.add(i)
        }
      } else if (before.categories || now.categories) {
        // Categories on one side and amounts on the other: nothing carries over.
        classes.clear()
      }
      if (this._mutesPaused) continue
      this._applyMutes(series, classes)
    }
  }

  /**
   * Mute `classes` on a series that has none muted. A class it cannot mute is
   * dropped from the legend's record, so the two never disagree.
   */
  private _applyMutes(series: AnySeries, classes: Set<number>): void {
    for (const classIndex of classes) {
      if (series.toggleClass(classIndex)) continue
      // A hexbin has no colour scale until its first draw has binned the
      // points, so it cannot answer yet. Its classes are kept by index.
      if (series instanceof HexbinSeries) series.mutedClasses.add(classIndex)
      else classes.delete(classIndex)
    }
  }

  /**
   * Hold the reader's muted classes back while the legend is hidden, and put
   * them back when it returns.
   *
   * A class muted on a wide screen and then hidden with the legend (a
   * responsive rule for a phone, or `updateOptions`) left grey regions with
   * nothing on screen to say why or to switch them back on. Clearing the mutes
   * would fix that at the cost of the reader's choice, which a rotation back
   * to landscape should not cost them. So the series show every class while
   * the legend is hidden, and the legend keeps its record, so the same classes
   * are muted again, and its buttons say so, when it is shown.
   *
   * Runs before every draw, after the component options are synced, so the
   * geometry drawn next already matches.
   */
  private _syncLegendMutePause(): void {
    const hidden = this.config.legend?.show === false
    if (hidden === this._mutesPaused) return
    this._mutesPaused = hidden
    const muted = this.legend?.muted
    if (!muted?.size) return
    const byIndex = new Map(this.series.map((s) => [s.index, s]))
    for (const [index, classes] of muted) {
      const series = byIndex.get(index)
      if (!series) continue
      if (!hidden) {
        this._applyMutes(series, classes)
        continue
      }
      for (const classIndex of classes) {
        // Toggle to "showing", not blindly: a class the series could not mute
        // (a hexbin before its first bin) toggles on, and back off again.
        if (series.toggleClass(classIndex)) series.toggleClass(classIndex)
      }
      if (series instanceof HexbinSeries) series.mutedClasses.clear()
    }
  }

  // --- drawing --------------------------------------------------------------

  private _draw(): void {
    if (!this.renderer || !this.geo) return

    // Fills, pattern inks and legend ramps sample colours, and the ones only the
    // browser can read resolve inside this map (see `_buildSeries`).
    withColorScope(this.element, () => {
      this._syncComponentOptions()
      this._syncLegendMutePause()
      this._applyMotionVars()
      this._drawBaseLayers()
      this._drawTiles()
      this._drawGeometry()

      this._bindMarkEvents()
      this._drawOverlay()
      this._drawLegend()
      this._drawAttribution()
      this._setupA11y()
    })
  }

  /**
   * Hand the tile layer the live options and re-place its tiles. Every caller
   * of `_draw` has either refitted the projection or may have changed
   * `geo.tiles`, and re-placing the twenty-odd tiles on screen is cheap.
   */
  private _drawTiles(): void {
    if (!this.tiles) return
    this.tiles.setOptions(this.config.geo.tiles)
    this.tiles.refresh()
  }

  /** Debug-mode note when tiles are configured on a projection they cannot draw on. */
  private _warnTiles(): void {
    // Tiles are part of the geography view. A grid layout is drawn on its own
    // plane, so they stand down there by design and come back when the layout
    // is switched off; telling the caller to set the projection they already
    // set would be wrong, and on a page that toggles it, said on every toggle.
    if (this.mapMeta?.layout) return
    const problem = this.tiles?.problem
    if (problem) this.warnings.push(problem)
  }

  /**
   * Draw the world-space layers: features, symbols, marks and paths.
   *
   * Split out of `_draw` because it is also the whole of what a globe rotation
   * has to redo. A spin changes every projected coordinate on the map, but it
   * changes nothing about the legend, the attribution or the accessible
   * description, and rebuilding those sixty times a second is how a smooth
   * gesture turns into a janky one.
   */
  private _drawGeometry(): void {
    if (!this.renderer || !this.geo) return

    for (const series of this.renderTargets) {
      switch (series.kind) {
        case 'features':
          this._drawFeatureSeries(series)
          break

        case 'symbols':
          this.renderer.drawSymbols({
            symbols: (series as BubbleSeries).symbols(),
            seriesId: series.id,
          })
          break

        case 'marks':
          this.renderer.drawMarks({
            marks: (series as MarkerSeries).marks(this.viewport.camera.k),
            seriesId: series.id,
          })
          break

        case 'spikes':
          this._drawSpikes(series as SpikeSeries)
          break

        case 'bins':
          this.renderer.drawBins({
            bins: (series as HexbinSeries).binSpecs(this.viewport.camera.k),
            stroke: series.config.stroke,
            opacity: series.config.opacity ?? 1,
            seriesId: series.id,
          })
          break

        case 'paths': {
          const pathSeries = series as ArcSeries | LineSeries
          this.renderer.drawPaths({
            paths: pathSeries.paths(),
            seriesId: pathSeries.id,
            markClass: pathSeries.type === 'line' ? 'apexmaps-line' : undefined,
            animateFlow: this._flowTravels(pathSeries.items.length),
          })
          const endpoints = pathSeries.endpoints(this.viewport)
          if (endpoints.length) {
            this.renderer.drawSymbols({
              symbols: endpoints.map((e) => ({ ...e, stroke: { width: 0 } })),
              seriesId: `${pathSeries.id}-ends`,
            })
          }
          break
        }
      }
    }
  }

  /** Draw a spike series at the current zoom, far spikes clipped outside the globe. */
  private _drawSpikes(series: SpikeSeries): void {
    if (!this.renderer) return
    this.renderer.drawSpikes({
      spikes: series.spikes(this.viewport.camera.k || 1),
      seriesId: series.id,
      batched: series.batched,
      opacity: series.config.opacity ?? 0.9,
      stroke: series.config.stroke,
      disc: series.direction === 'radial' ? series.disc() : null,
    })
    // A spike that has just turned into view past the limb is a new element,
    // which has not been told about the selection yet.
    if (this.selection.size) this._applySelectionStyles()
  }

  private _drawFeatureSeries(series: FeatureSeries): void {
    if (!this.renderer || !this.geo) return
    this.renderer.drawFeatures({
      features: this.geo.features,
      fill: (f) => series.fillFor(f),
      paint: series.painted ? (f) => series.paintFor(f) : undefined,
      shapeFor: series instanceof PixelSeries ? (f) => series.shapeFor(f) : undefined,
      stroke: series.config.stroke,
      opacity: series.config.opacity ?? 1,
      seriesId: series.id,
    })
    // Every pass for a pixel series, columns or not, so one that loses its
    // height has its faces taken down.
    if (series instanceof PixelSeries) this._drawColumns(series)
  }

  /**
   * Stand a pixel series' columns at their heights: tweened there after a data
   * update or a legend toggle, put there directly by any other draw.
   *
   * A tween starts from the heights on screen, which mid-way through another
   * tween or the grow are that motion's current frame, so a second update
   * carries on from where the columns are. A draw that is not an update (a
   * resize, or a legend that changed height and refitted the plot) leaves a
   * motion of the same series running when it is still heading for the same
   * heights: each frame builds the outlines from the series as it stands, so the
   * columns follow the new projection without starting over.
   */
  private _drawColumns(series: PixelSeries): void {
    if (!this.renderer) return
    const id = series.id
    const target = series.columnHeights()
    const playing = this._columnMotion.get(id)
    if (playing?.motion.running) {
      if (!this._columnTween && playing.series === series && sameHeights(playing.to, target)) {
        this._paintColumns(series, playing.motion.current(), playing.keep)
        return
      }
      playing.motion.stop()
    }
    this._columnMotion.delete(id)
    const from = playing?.motion.running === false ? playing.motion.current() : undefined
    const start = from ?? this._columnDrawn.get(id)

    if (this._columnTween && start && target.size && !sameHeights(start, target)) {
      const duration = this._columnMotionMs(series)
      if (duration > 0) {
        const tweens: ColumnTween[] = []
        for (const [key, to] of target)
          tweens.push({ key, from: start.get(key) ?? null, to, delay: 0 })
        if (this._playColumns(series, target, tweens, duration, 'cubicInOut')) return
      }
    }
    this._paintColumns(series, target, null)
  }

  /**
   * Start a grow or a tween. False when there was nothing to play, in which
   * case the caller paints the final heights itself.
   */
  private _playColumns(
    series: PixelSeries,
    to: ColumnHeights,
    tweens: ColumnTween[],
    duration: number,
    ease: string,
  ): boolean {
    // Faces for every run that stands above the ground at either end, kept
    // for the whole motion, so none is created or removed mid-way and each
    // frame is a rewrite of outlines alone.
    const keep = new Set<string>()
    for (const tween of tweens) {
      if (tween.to.some((e) => e > 0) || tween.from?.some((e) => e > 0)) keep.add(tween.key)
    }
    const motion = ColumnMotion.run({
      tweens,
      duration,
      ease,
      paint: (heights, done) => {
        if (done) {
          this._columnMotion.delete(series.id)
          this._paintColumns(series, heights, null)
        } else {
          this._paintColumns(series, heights, keep)
        }
      },
    })
    if (!motion) return false
    this._columnMotion.set(series.id, { motion, series, to, keep })
    return true
  }

  /**
   * Write a pixel series' columns at the given heights. A frame of a motion
   * (`keep` set) rewrites outlines only when every face is already there;
   * anything else goes through the full draw, which creates and orders faces
   * and gives them their fills, and then the selection and the hover are put
   * back on them.
   */
  private _paintColumns(
    series: PixelSeries,
    heights: ColumnHeights,
    keep: ReadonlySet<string> | null,
  ): void {
    if (!this.renderer) return
    const faces = series.columnFaces(heights, keep ?? undefined)
    if (!keep || !this.renderer.moveColumns({ faces, seriesId: series.id })) {
      this.renderer.drawColumns({
        faces,
        seriesId: series.id,
        disc: series.radial ? series.disc() : null,
      })
      // A face created by this draw (a region rising off the ground) has not
      // been told about the selection yet; the region paths kept theirs.
      if (this.selection.size) this._applySelectionStyles()
      if (this.hovered?.seriesId === series.id) this._tintFaces(series, this.hovered.markKey)
    }
    if (!keep) this._columnDrawn.set(series.id, heights)
    if (this.hovered?.seriesId === series.id) this._drawLift(series, this.hovered.markKey, heights)
  }

  /**
   * How long a column tween runs, in ms: the map's animation speed, or 0 when
   * the map is not animating, when the reader asked for reduced motion, or when
   * the faces and the other marks together are past the motion budget, where
   * rewriting every outline each frame would drop frames.
   */
  private _columnMotionMs(series: PixelSeries): number {
    const speed = this._markAnimationMs()
    if (speed <= 0) return 0
    const budget = motionBudget(this._markCount() + series.columnFaceCount())
    return budget.animate && budget.properties === 'all' ? speed : 0
  }

  /** The heights a pixel series' columns stand at on screen now. */
  private _columnHeightsNow(series: PixelSeries): ColumnHeights {
    const playing = this._columnMotion.get(series.id)
    if (playing?.motion.running) return playing.motion.current()
    return this._columnDrawn.get(series.id) ?? series.columnHeights()
  }

  /**
   * Grow every pixel series' columns out of the ground on first paint, in a
   * ripple from the middle of the map: the entrance, in place of the fade the
   * other layers get. False when there are no columns to grow, or too many
   * faces to grow them smoothly, in which case the map fades in as usual.
   *
   * @param speed The map's animation speed, which scales the ripple: 600ms of
   *   spread and 450ms per column at the normal 350.
   */
  private _growColumns(speed: number): boolean {
    const bounds = this.geo ? this.viewport.measure(this.geo.collection) : null
    if (!bounds || !this.renderer) return false
    const origin: WorldPoint = [
      (bounds[0][0] + bounds[1][0]) / 2,
      (bounds[0][1] + bounds[1][1]) / 2,
    ]
    const pace = speed / 350
    let grew = false
    for (const series of this.renderTargets) {
      if (!(series instanceof PixelSeries) || !series.columns) continue
      const budget = motionBudget(this._markCount() + series.columnFaceCount())
      if (!budget.animate || budget.properties !== 'all') continue
      const target = series.columnHeights()
      const centres = series.columnCentres()
      const ordered = orderFromPoint([...target.keys()], origin, (key) => centres.get(key))
      const tweens: ColumnTween[] = ordered.map(({ item, order }) => ({
        key: item,
        from: null,
        to: target.get(item)!,
        delay: order * GROW_SPREAD * pace,
      }))
      if (this._playColumns(series, target, tweens, GROW_EACH * pace, 'cubicOut')) grew = true
    }
    return grew
  }

  /** Settle every column motion at its final heights, as an export needs. */
  private _settleColumns(): void {
    for (const { motion } of [...this._columnMotion.values()]) motion.settle()
    this._columnMotion.clear()
  }

  /** Stop every column motion where it is, as a teardown needs. */
  private _stopColumns(): void {
    for (const { motion } of this._columnMotion.values()) motion.stop()
    this._columnMotion.clear()
  }

  /** Darken a hovered region's column faces, as its dots are darkened. */
  private _tintFaces(series: PixelSeries, markKey: string | number): void {
    const states = this.config.states?.hover
    if (states?.enabled === false) return
    const faces = this.renderer?.columnsFor(series.id, markKey) ?? []
    if (!faces.length) return
    clearColorCache(this.element)
    const amount = states?.brightness ?? 0.08
    withColorScope(this.element, () => {
      for (const face of faces) {
        const base = face.getAttribute('data-fill')
        if (base) face.setAttribute('fill', darken(base, amount))
        face.classList.add('is-hovered')
      }
    })
  }

  /** `states.hover.lift` as drawn: 0 when hover feedback is off. */
  private _liftHeight(): number {
    const states = this.config.states?.hover
    if (states?.enabled === false) return 0
    const lift = states?.lift ?? DEFAULT_LIFT
    return Number.isFinite(lift) && lift > 0 ? lift : 0
  }

  /**
   * Raise a hovered or focused region's columns above every other column, or
   * take the raised copy down when there is nothing to raise.
   */
  private _drawLift(series: PixelSeries, markKey: string | number, heights?: ColumnHeights): void {
    if (!this.renderer || !this.geo) return
    const lift = series.columns ? this._liftHeight() : 0
    const feature = lift > 0 ? this.geo.features.find((f) => (f.key || f.index) === markKey) : null
    if (!feature) {
      this.renderer.drawColumnLift({ faces: [] })
      return
    }
    const amount = this.config.states?.hover?.brightness ?? 0.08
    clearColorCache(this.element)
    const faces: ColumnFaceSpec[] = withColorScope(this.element, () =>
      series
        .liftFaces(feature, lift, heights ?? this._columnHeightsNow(series))
        .map((face) => ({ ...face, fill: darken(face.fill, amount) })),
    )
    this.renderer.drawColumnLift({ faces, lift, rise: this._markAnimationMs() > 0 })
  }

  private _drawBaseLayers(): void {
    if (!this.renderer || !this.viewport.path) return
    const { sphere, graticule } = this.config.geo

    const draw = (
      d: string,
      className: string,
      style: { fill?: string; stroke?: string; width?: number },
    ) => {
      this.renderer?.drawBasePath(
        d,
        {
          fill: style.fill || 'none',
          stroke: style.stroke ?? 'none',
          'stroke-width': style.width ?? 0.5,
        },
        className,
      )
    }
    const clear = (className: string) => {
      this.renderer?.clearBasePath(className)
    }

    // Both are drawn in longitude and latitude, which a layout does not have:
    // its coordinates are cells or circles on a plane. Through that plane the
    // sphere came out as a stray rectangle, and a graticule whose path came out
    // empty left the geography view's lines standing behind the layout. Kept in
    // the options, so they return with the geography.
    const layout = !!this.mapMeta?.layout
    if (sphere?.show && !layout) {
      const d = this.viewport.path({ type: 'Sphere' })
      if (d) {
        draw(d, 'apexmaps-sphere', {
          fill: sphere.fill || 'none',
          stroke: sphere.stroke ?? 'rgba(128,128,128,0.4)',
          width: sphere.width ?? 0.5,
        })
      }
    } else {
      clear('apexmaps-sphere')
    }

    if (graticule?.show && !layout) {
      const generator = geoGraticule()
      if (graticule.step) generator.step([graticule.step, graticule.step])
      const d = this.viewport.path(generator())
      if (d) {
        draw(d, 'apexmaps-graticule', {
          fill: 'none',
          stroke: graticule.color ?? 'rgba(128,128,128,0.25)',
          width: graticule.width ?? 0.5,
        })
      }
    } else {
      clear('apexmaps-graticule')
    }
  }

  /**
   * Lay out the screen-space overlay: annotations first, then labels.
   *
   * The order is the contract. Annotations publish the boxes they occupy and
   * labels treat those as already taken, so a generated label gives way to an
   * editorial one rather than winning by arriving first.
   */
  private _drawOverlay(): void {
    this._drawAnnotations()
    this._drawLabels()
  }

  /**
   * Re-point every component at the live config.
   *
   * Components take their options at construction, and construction happens in
   * `_mountShell` (once) or `_buildViewport` (only for a map or projection
   * change). `buildConfig` returns a fresh tree each time, so without this an
   * `updateOptions` that changed nothing else left each component reading a
   * snapshot from first render. That had silently broken `dataLabels`,
   * `legend.position`/`align` and `tooltip.offset` for any caller who set them
   * after render, which is the same "set it and get silence" failure the
   * options audit exists to prevent; it also covers responsive rules, which
   * reach these components by exactly the same path.
   */
  private _syncComponentOptions(): void {
    this._applyLegendLayout()
    if (this.labels) {
      this.labels.options = this.config.dataLabels
      // In the colour scope `_draw` opens, so the theme's tokens resolve here.
      this.labels.setTheme(this._isDark())
    }
    if (this.annotations) {
      this.annotations.options = this.config.annotations
      // The same filter the component already has, unless it missed a change,
      // in which case it lands as a cut: a redraw is no moment to start a fade.
      this.annotations.setFilter(this._annotationFilter, { animate: false })
    }
    if (this.legend) {
      this.legend.options = this.config.legend
      this.legend.sizeLabel = this._text.sizeLegend
      this.legend.heightLabel = this._text.heightLegend
      this.legend.spikeLabel = this._text.spikeLegend
    }
    if (this.tooltip) this.tooltip.options = this.config.tooltip
  }

  private _drawAnnotations(): void {
    if (!this.annotations) return
    this.annotations.resolve()
    this.annotations.layout()
    this._noteAnnotations()
  }

  /**
   * List the annotations' notes among the map's warnings, in place of the ones
   * listed last time. A globe redraws its overlay on every turning frame, and
   * pushing the same notes each time piled up a copy per frame, which a scene
   * hiding the annotation then could not clear.
   */
  private _noteAnnotations(): void {
    const next = this.annotations?.warnings ?? []
    const previous = this._annotationNotes
    const listed = previous.every((note) => this.warnings.includes(note))
    if (listed && sameKeys(previous, next)) return
    for (const note of previous) {
      for (let at = this.warnings.indexOf(note); at >= 0; at = this.warnings.indexOf(note)) {
        this.warnings.splice(at, 1)
      }
    }
    this.warnings.push(...next)
    this._annotationNotes = [...next]
  }

  /**
   * Show the story-owned annotations a scene names and hide the rest, fading
   * between the two (see `components/Annotations`).
   *
   * Nothing else is redrawn: the annotations re-resolve, since a hidden one was
   * never resolved, and the labels re-lay out against the space they now
   * reserve. The annotations' own notes are swapped for the new ones, so a
   * hidden annotation stops reporting that it matches nothing and a shown one
   * starts.
   *
   * @param filter Null when no story owns any annotation, which shows them all.
   * @param animate False for a cut, with no fade in or out.
   */
  private _setAnnotationFilter(
    filter: AnnotationFilter | null,
    { animate = true }: { animate?: boolean } = {},
  ): void {
    this._annotationFilter = filter
    const annotations = this.annotations
    if (!annotations) return
    annotations.setFilter(filter, { animate })
    if (!this.geo || !this.renderer) return

    annotations.resolve()
    annotations.layout()
    this._noteAnnotations()
    this.labels?.layout(annotations.reserved)
  }

  private _drawLabels(): void {
    if (!this.labels || !this.geo) return
    const reserved = this.annotations?.reserved ?? []
    const cfg = this.config.dataLabels
    const featureSeries = this.renderTargets.find((s) => s.kind === 'features')
    const labelledSeries = this.renderTargets.find((s) => s.config.labels?.show)
    const enabled = cfg.enabled || !!labelledSeries

    if (!enabled || !featureSeries) {
      this.labels.setCandidates([])
      this.labels.layout(reserved)
      return
    }

    // A pack may recommend what to label with. A hex layout does: its cells are
    // sized for a key, so "District of Columbia" spills three cells wide and
    // collision hiding then drops most of the labels on the map. Explicit
    // config still wins, and so does a series that names its own field.
    const field =
      cfg.field ??
      labelledSeries?.config?.labels?.field ??
      (this.mapMeta?.labelField as string | undefined)
    const candidates: LabelCandidate[] = []

    // What each label sits on, so it can pick its ink (see `components/Labels`).
    // The topmost feature series is the one drawn, and a selection's CSS muting
    // replaces the series opacity on the mark rather than multiplying it.
    const fillSeries = this.renderTargets.filter(isFeatureSeries).pop()
    const seriesOpacity = fillSeries?.config.opacity ?? 1
    const mutedOpacity = this.config.states.muted?.opacity ?? 0.25
    const muting = this.selection.size > 0 && mutedOpacity < 1

    for (const feature of this.geo.features) {
      const anchor = this.anchors.get(feature.index)
      if (!anchor) continue

      const value = featureSeries.valueFor(feature)
      const text = resolveLabelText({
        feature,
        field,
        value,
        formatter: cfg.formatter,
      })
      if (!text) continue

      candidates.push({
        text,
        world: anchor.world,
        // Bigger features and larger values win when labels collide, which keeps
        // the surviving labels the informative ones.
        // A category (an ordinal series) is no amount: area alone decides.
        priority: anchor.area + (typeof value === 'number' ? Math.abs(value) : 0) * 1e-6,
        featureArea: anchor.area,
        key: feature.key,
        fill: fillSeries?.fillFor(feature),
        opacity: muting && !this.selection.has(feature.key) ? mutedOpacity : seriesOpacity,
      })
    }

    this.labels.setCandidates(candidates)
    this.labels.layout(reserved)
  }

  private _drawLegend(): void {
    if (!this.legend) return
    this._heightKeyLevel = null

    const sections: LegendSection[] = []
    const dorling = this._dorlingLegend()
    if (dorling) sections.push(dorling)
    for (const series of this.renderTargets) {
      if (series instanceof BubbleSeries) {
        sections.push({
          title: series.legendTitle(),
          sizes: series.sizeLegend(),
          seriesIndex: series.index,
        })
        if (series.colorScale) {
          sections.push({
            items: series.colorScale.legendItems(),
            continuous: series.colorScale.continuous,
            gradient: legendGradient(series.colorScale),
            zero: series.colorScale.zeroPosition(),
            seriesIndex: series.index,
          })
        }
        continue
      }

      if (series instanceof MarkerSeries) {
        if (series.colorScale) {
          sections.push({
            title: series.legendTitle(),
            items: series.colorScale.legendItems(),
            continuous: false,
            seriesIndex: series.index,
          })
        }
        continue
      }

      if (series instanceof SpikeSeries) {
        // Reference spikes side by side, as the map draws its own. Radial
        // spikes show their whole length only where they stand at the limb,
        // so the key says that is what it measures.
        const heights = series.heightKey(HEIGHT_KEY_TALLEST).map((e) => ({
          value: e.value,
          label: e.label,
          height: e.radius,
        }))
        if (heights.length) {
          const title = series.legendTitle()
          sections.push({
            title: series.direction === 'radial' ? `${title ?? 'Height'}, at the limb` : title,
            heights,
            heightShape: {
              shape: 'spike',
              tilt: 0,
              shading: series.config.height?.shading,
              width: series.width,
            },
            seriesIndex: series.index,
          })
        }
        if (series.colorScale) {
          sections.push({
            items: series.colorScale.legendItems(),
            continuous: series.colorScale.continuous,
            gradient: legendGradient(series.colorScale),
            zero: series.colorScale.zeroPosition(),
            seriesIndex: series.index,
          })
        }
        continue
      }

      if (series instanceof HexbinSeries) {
        // Only after the lattice exists: the values being classed are the bin
        // aggregates, so there is no scale to legend before the first draw.
        if (series.colorScale) {
          sections.push({
            title: series.legendTitle(),
            items: series.colorScale.legendItems(),
            continuous: series.colorScale.continuous,
            gradient: legendGradient(series.colorScale),
            zero: series.colorScale.zeroPosition(),
            seriesIndex: series.index,
          })
        }
        continue
      }

      if (series instanceof ArcSeries || series instanceof LineSeries) {
        if (series.colorScale) {
          sections.push({
            title: series.legendTitle(),
            items: series.colorScale.legendItems(),
            continuous: series.colorScale.continuous,
            gradient: legendGradient(series.colorScale),
            zero: series.colorScale.zeroPosition(),
            seriesIndex: series.index,
          })
        }
        continue
      }

      if (series instanceof ChoroplethSeries) {
        sections.push({
          title: series.legendTitle(),
          items: series.legendItems(),
          continuous: series.scale.continuous,
          gradient: legendGradient(series.scale),
          zero: series.scale.zeroPosition(),
          seriesIndex: series.index,
        })
        // The key to the columns, beside the key to their colours. Drawn at
        // the zoom level the reader is at, because the columns ride the zoom.
        if (series instanceof PixelSeries && series.columns) {
          const level = clusterLevel(this.viewport.camera.k)
          this._heightKeyLevel = level
          const heights = series.heightKey(levelScale(level), HEIGHT_KEY_TALLEST)
          if (heights.length) {
            // On a globe the dots stand as radial spikes, which show their
            // whole length only at the limb, and the key says so.
            sections.push({
              title: series.radial ? `${series.heightLabel()}, at the limb` : series.heightLabel(),
              heights,
              heightShape: series.radial
                ? { shape: 'spike', tilt: 0, shading: series.heightOptions?.shading, width: 4 }
                : {
                    shape: series.shape,
                    tilt: this.viewport.tilt,
                    shading: series.heightOptions?.shading,
                  },
              seriesIndex: series.index,
            })
          }
        }
      }
    }

    this.legend.render(sections)
  }

  /**
   * The nested reference circles for a Dorling layout, first in the legend,
   * because size is what the layout is for.
   *
   * Sized at the fit, not at the current zoom, as a bubble legend is: it is a
   * key to the map as framed, and one that swelled with every zoom step would
   * jostle the rest of the legend about while saying nothing new. It has no
   * `seriesIndex`, so it is not a control: a size is not a class a reader could
   * switch off (see `BubbleSeries.toggleClass`).
   */
  private _dorlingLegend(): LegendSection | null {
    const state = this._drawsDorling() ? this._dorling : null
    if (!state) return null
    // Pixels per emitted unit under the identity fit, read off the projection
    // so the legend follows a resize with the circles it describes.
    const origin = this.viewport.project([0, 0])
    const across = this.viewport.project([1, 0])
    if (!origin || !across) return null
    const unit = Math.hypot(across[0] - origin[0], across[1] - origin[1]) / DORLING_UNIT
    const sizes = state.scale
      .legendEntries()
      .map((entry) => ({ ...entry, radius: entry.radius * unit }))
      .filter((entry) => entry.radius > 0)
    return sizes.length ? { title: state.name, ownTitle: true, sizes } : null
  }

  private _drawAttribution(): void {
    // The tile provider's credit first, while its tiles are on screen: it is the
    // larger share of what the reader is looking at.
    const tileCredit = this.tiles?.visible ? this.config.geo.tiles?.attribution : undefined
    const text = [tileCredit, attributionFor([this.mapId])].filter(Boolean).join(' · ')
    remove(this._attribution)
    this._attribution = null
    if (!text) return
    // Rendered automatically: a licence obligation that depends on the developer
    // remembering it is a licence obligation that gets breached.
    this._attribution = html('div', { class: 'apexmaps-attribution', text })
    this.plot?.appendChild(this._attribution)
  }

  /**
   * The sentence about what a pixel series' columns show: what the height is,
   * its range, and the three tallest. Only when the columns are drawn, since a
   * height drawn flat shows nothing to describe.
   */
  private _describeHeight(
    series: PixelSeries,
  ):
    | { name: string; domain: [number, number]; tallest: { name: string; value: number }[] }
    | undefined {
    if (!series.columns || !this.geo) return undefined
    const valued = this.geo.features
      .map((f) => ({ name: Tooltip.defaultTitle(f), value: series.heightFor(f) }))
      .filter((e): e is { name: string; value: number } => e.value != null && e.value > 0)
      .sort((a, b) => b.value - a.value)
    if (!valued.length) return undefined
    return {
      name: series.heightLabel(),
      domain: [valued[valued.length - 1].value, valued[0].value],
      tallest: valued.slice(0, 3),
    }
  }

  private _setupA11y(): void {
    if (!this.a11y || !this.renderer?.root || !this.geo) return
    const primary = this.renderTargets.find((s) => s.kind === 'features') ?? this.renderTargets[0]

    const values = primary instanceof ChoroplethSeries ? [...primary.values.values()] : []
    const withValues = values.filter((v) => v != null)

    // Categories have no range and no highest: an ordinal scale's domain is its
    // category indices, and sorting names by value ranked them arbitrarily.
    const ordinal = primary instanceof ChoroplethSeries && primary.scale.isOrdinal
    const featureSeries = primary?.kind === 'features' && !ordinal ? primary : undefined
    const extremes = this.geo.features
      .map((f) => ({
        name: Tooltip.defaultTitle(f),
        value: featureSeries?.valueFor(f) ?? null,
      }))
      .filter((e): e is { name: string; value: number } => e.value != null)
      .sort((a, b) => b.value - a.value)
      .slice(0, 3)

    // The bubbles, markers and routes a reader can walk to. With no series of
    // regions at all, the first of them is what the map is about: `primary` is
    // then the automatic basemap, drawn only so the points have a coastline, and
    // describing it gave "Choropleth map of 177 areas" for a map of twelve cities.
    const itemSeries = this.series.filter(isItemSeries)
    const itemData = this.series.some((s) => s.kind === 'features') ? undefined : itemSeries[0]

    const text = this._text
    // A Dorling layout says what the circles are, because nothing else on the
    // page does for a reader who cannot see them: that size is the value, and
    // that where a circle sits is only near its region.
    const dorling = this._drawsDorling() ? this._dorling : null
    const dorlingSentence = dorling
      ? ` ${fillTemplate(text.dorling.description, { name: dorling.name })}`
      : ''

    let description =
      this.config.a11y.description === 'auto'
        ? (itemData
            ? this._describeItemSeries(itemData)
            : A11y.describe({
                type: this.config.chart.type ?? 'choropleth',
                featureCount: this.geo.features.length,
                seriesName: primary?.legendTitle(),
                domain:
                  primary instanceof ChoroplethSeries && !ordinal
                    ? primary.scale.domain
                    : undefined,
                extremes,
                classDescription:
                  primary instanceof ChoroplethSeries
                    ? Legend.describe(primary.legendItems())
                    : undefined,
                noDataCount: values.length - withValues.length,
                height: primary instanceof PixelSeries ? this._describeHeight(primary) : undefined,
              })) + dorlingSentence
        : (this.config.a11y.description ?? '')

    const label = this.config.a11y.label ?? description.split('.')[0]
    // The scene goes first and the map's own description follows, so the map
    // never describes a scene the reader has left. The name stays the map's.
    const scene = this._sceneText
    if (scene) {
      const prefix = [scene.text, scene.description]
        .filter((part): part is string => !!part)
        .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`))
        .join(' ')
      description = description ? `${prefix} ${description}` : prefix
    }

    if (!this._a11yMounted) {
      this.a11y.mount(this.renderer.root, { label, description })
      this._a11yMounted = true
    } else {
      // Drilling and `updateSeries` both change what the map says, so the
      // description has to change with them. A stale description is worse than a
      // generic one: it describes a level the reader has already left.
      this.a11y.update({ label, description })
    }
    // Regions are stops when they carry data, or when nothing else does (a bare
    // basemap). Under points or routes they are substrate, and walking 177
    // country names with nothing to say about them buries the twelve that matter.
    const stops: A11yStop[] = itemData
      ? []
      : this.geo.features.map((feature) => ({ kind: 'feature' as const, feature }))
    for (const series of itemSeries) {
      series.items.forEach((_, index) => stops.push({ kind: 'item', seriesId: series.id, index }))
    }
    this.a11y.setNavigationOrder(stops, (stop) =>
      stop.kind === 'feature'
        ? this.anchors.get(stop.feature.index)?.world
        : this._itemSeries(stop.seriesId)?.itemAt(stop.index)?.anchor,
    )

    // Under a Dorling layout every region row gains the size its circle is drawn
    // at, since that is the other half of what the map shows.
    const sizeCell = (f: NormalizedFeature): string | number => {
      const size = dorling?.sizes.get(f.key)
      return size == null ? text.noData : size
    }

    if (primary instanceof ChoroplethSeries) {
      // A column of its own when the height shows a measure the colour does
      // not; a height that is the series' value would repeat the column beside it.
      const height = primary instanceof PixelSeries && primary.heightIsDistinct ? primary : null
      this.a11y.renderTable({
        caption: primary.legendTitle() ?? text.dataTable.caption,
        columns: [
          text.dataTable.area,
          primary.legendTitle() ?? text.dataTable.value,
          ...(height ? [height.heightLabel()] : []),
          ...(dorling ? [dorling.name] : []),
        ],
        rows: this.geo.features.map((f) => {
          const v = primary.valueFor(f)
          const row: (string | number)[] = [
            Tooltip.defaultTitle(f),
            v == null ? primary.scale.nullLabel : v,
          ]
          if (height) row.push(height.heightFor(f) ?? text.noData)
          if (dorling) row.push(sizeCell(f))
          return row
        }),
      })
    } else if (dorling && !itemData) {
      // Circles sized from the regions' own properties, with no series to
      // colour them: the sizes are the data, and the only table there is.
      this.a11y.renderTable({
        caption: dorling.name,
        columns: [text.dataTable.area, dorling.name],
        rows: this.geo.features.map((f) => [Tooltip.defaultTitle(f), sizeCell(f)]),
      })
    } else {
      // Bubble, marker and arc series get their table from their own rows.
      // `dataTable: true` that silently renders nothing on a bubble map would be
      // an accessibility option that only works on one map type. Read off
      // `this.series` rather than `primary`: on a symbol-only map, `primary` is
      // the automatic basemap, which is substrate with nothing to tabulate.
      const dataSeries = this.series.find((s): s is ItemSeries => s.kind !== 'features')
      if (dataSeries?.items.length) {
        this.a11y.renderTable({
          caption: dataSeries.legendTitle() ?? text.dataTable.caption,
          columns: [text.dataTable.item, dataSeries.legendTitle() ?? text.dataTable.value],
          rows: dataSeries.items.map((item) => [
            String(item.name ?? item.key),
            item.value == null ? text.noData : item.value,
          ]),
        })
      }
    }
  }

  // --- interaction ----------------------------------------------------------

  /**
   * Create (or recreate) the gesture handling from the current config.
   *
   * Idempotent on purpose: `updateOptions` calls it again when the interaction
   * tree changes, because ZoomPan decides its listener set at attach time and a
   * gesture handler reading an abandoned config is how "zoom.enabled: false set
   * later does nothing" happens.
   */
  /**
   * The interaction tree, with the pack's own recommendation folded in.
   *
   * A pack that declares itself `fixed` is a diagram rather than a place: a hex
   * tilegram has no detail that sharpens on zoom and nothing off-screen to pan
   * to, so both gestures default off and the wheel and the drag go back to the
   * page. Read from `userOptions` rather than the resolved config for the same
   * reason the projection default is: the resolved tree always carries the
   * global defaults and cannot say whether the caller asked for them.
   */
  private _interactionOptions(): InteractionOptions {
    let options = this.config.interaction
    const asked = this.userOptions.interaction ?? {}
    if (this.mapMeta?.fixed) {
      options = {
        ...options,
        zoom: { ...options.zoom, enabled: asked.zoom?.enabled ?? false },
        pan: { ...options.pan, enabled: asked.pan?.enabled ?? false },
      }
    }
    // A scroll story pins the map while the page scrolls past it. The wheel,
    // a drag and a globe spin would each take the scroll for the map, and with
    // a drag claimed a phone reader cannot scroll past a full-height map at
    // all, so all three default off there. Pinch and the keyboard keys stay,
    // and `touch-action` then leaves the page its scroll.
    if (this._scrollStory()) {
      options = {
        ...options,
        zoom: { ...options.zoom, wheel: asked.zoom?.wheel ?? false },
        pan: { ...options.pan, enabled: asked.pan?.enabled ?? false },
        rotate: { ...options.rotate, enabled: asked.rotate?.enabled ?? false },
      }
    }
    return options
  }

  /** Whether the page's scroll drives the story. */
  private _scrollStory(): boolean {
    return this._storyResolution().drivers.scroll !== null
  }

  private _attachInteraction(): void {
    if (!this.camera || !this.plot) return
    this.zoomPan?.detach()
    // On the container rather than the plot, so Escape works while focus is on the
    // breadcrumb or the legend, and in the capture phase so a drilldown can claim
    // it before the a11y handler treats it as "leave the map". Re-adding the same
    // bound listener is a no-op, so recreation does not stack handlers.
    this.element.addEventListener('keydown', this._onKeyDown, true)
    // On the plot rather than the SVG, so a tap on the zoom buttons counts as
    // tapping somewhere else. Idempotent for the same reason as the line above.
    for (const type of TOUCH_EVENTS) this.plot.addEventListener(type, this._onTouchPointer)
    const selection = this.config.interaction.selection ?? {}
    if (selection.modifier === 'none' && this.config.interaction.pan?.enabled !== false) {
      this.warnings.push(
        "interaction.selection.modifier 'none' makes every drag a selection box, so it needs " +
          'pan.enabled: false. Panning keeps the drag, and the selection box is inactive.',
      )
    }

    // Rebuilt alongside ZoomPan so it reads the live interaction options, and
    // stopped first so a glide from the previous configuration cannot outlive it.
    this.globe?.stop()
    this.globe = new GlobeRotation({
      viewport: this.viewport,
      options: this._interactionOptions(),
      onChange: () => this._onRotate(),
      onEnd: () => this.emit('rotateEnd', { rotate: this.viewport.rotation }),
    })

    this.zoomPan = new ZoomPan({
      container: this.plot,
      camera: this.camera,
      options: this._interactionOptions(),
      emit: (event, payload) => this.emit(event as ApexMapsEventName, payload as never),
      onSelectBox: (box, phase, additive) => this._handleSelectBox(box, phase, additive),
      globe: this.globe,
      surface: this.renderer?.root,
    })
    this.zoomPan.attach()
    this._applyTouchAction()
    this._gesturesForScroll = this._scrollStory()

    // Rebuilt from the same live config, so `zoom.enabled: false` set later takes
    // the buttons with it: leaving controls on a map that no longer zooms would be
    // the same lie as an enabled `+` at maximum scale.
    if (this.zoomControls) {
      this.zoomControls.options = this._zoomControlsOptions()
      this.zoomControls.labels = this._text.zoomControls
      this.zoomControls.render(this._zoomControlsState())
    }
  }

  /**
   * Claim on the SVG exactly the touch gestures this map handles, and leave the
   * rest to the page (see `ZoomPan.touchAction`).
   *
   * On the SVG rather than the plot, so the zoom buttons and anything else drawn
   * beside it keep the page's gestures. Inline, because the stylesheet can fail
   * to arrive (a strict CSP blocks an injected `<style>`, never a style property
   * written from script) and the value is per map anyway; `ApexMaps.css` carries
   * the starting value that the first write replaces.
   */
  private _applyTouchAction(): void {
    const root = this.renderer?.root
    if (!root || !this.zoomPan) return
    applyTouchAction(root, this.zoomPan.touchAction)
  }

  /**
   * The controls' options in object form, `show: false` when they are off.
   *
   * `controls: false` is what a caller writes, and the resolved tree carries an
   * object; normalising here means the component never has to know about both.
   */
  private _zoomControlsOptions(): ZoomControlsOptions {
    const zoom = this._interactionOptions().zoom ?? {}
    if (zoom.enabled === false || zoom.controls === false) return { show: false }
    // Off in a scroll story unless asked for: there the page's scroll moves
    // the map on, and zoom buttons invite the reader to leave the story's view.
    if (this._scrollStory() && this.userOptions.interaction?.zoom?.controls === undefined) {
      return { show: false }
    }
    if (zoom.controls === true || zoom.controls == null) return { show: true }
    return zoom.controls
  }

  private _zoomControlsState(): ZoomControlsState {
    const camera = this.viewport.camera
    return {
      k: camera.k,
      minZoom: this.camera?.options.minZoom ?? 0.8,
      maxZoom: this.camera?.options.maxZoom ?? 4096,
      // A spun globe is somewhere the reader navigated to just as much as a pan is,
      // and `resetView` undoes it, so the button has to offer to.
      moved:
        camera.k !== 1 ||
        camera.x !== 0 ||
        camera.y !== 0 ||
        (this.viewport.rotatable && !sameRotation(this.viewport.rotation, this._initialRotation)),
    }
  }

  /**
   * Step the zoom about the centre of the plot, animated.
   *
   * Centre rather than the pointer, because a button press has no position on the
   * map: anchoring to where the button happens to sit would drag the geography
   * towards the corner. Animated for the same reason the double-click zoom is: a
   * scale change that teleports loses the reader's place.
   */
  private _zoomStep(direction: 1 | -1): void {
    if (!this.camera) return
    const step = this.config.interaction.zoom?.step ?? 1.6
    const factor = direction > 0 ? step : 1 / step
    const centre: ScreenPoint = [this.viewport.width / 2, this.viewport.height / 2]

    this.camera.stop()
    // Same shape as ZoomPan's double-click: compute the anchored destination with
    // the camera's own clamping, put the camera back, then ease to it.
    const before = { ...this.camera.state }
    this.camera.zoomAbout(factor, centre)
    const target = { ...this.camera.state }
    this.camera.set(before)
    if (target.k === before.k) return
    void this.camera.easeTo({ k: target.k, x: target.x, y: target.y, duration: 260 })
    this.emit('zoom', { k: target.k })
  }

  private _bindMarkEvents(): void {
    // One delegated listener per event per layer, rather than per mark: a
    // 3,000-county map would otherwise attach 12,000 listeners.
    for (const layer of [this.renderer?.marksLayer, this.renderer?.symbolLayer]) {
      if (!layer || layer.dataset.apexmapsBound === 'true') continue
      layer.addEventListener('pointerover', this._onMarkPointerOver)
      layer.addEventListener('pointermove', this._onMarkPointerMove)
      layer.addEventListener('pointerout', this._onMarkPointerOut)
      layer.addEventListener('click', this._onMarkClick)
      layer.dataset.apexmapsBound = 'true'
    }

    // The proximity pass listens on the whole SVG, because its entire point is
    // reacting to pointer positions that are NOT on a mark. Click runs in the
    // capture phase so it can decide before the layer handlers whether this
    // click belongs to a nearby point mark rather than the feature under it.
    const root = this.renderer?.root
    if (root && root.dataset.apexmapsSurfaceBound !== 'true') {
      root.addEventListener('pointermove', this._onSurfacePointerMove)
      root.addEventListener('pointerleave', this._onSurfacePointerLeave)
      root.addEventListener('click', this._onSurfaceClick, true)
      root.dataset.apexmapsSurfaceBound = 'true'
    }
  }

  /** Resolve a DOM event target to a mark, uniformly across series types. */
  private _resolveMark(event: Event): ResolvedMark | null {
    return this._markAt(event.target as Element | null)
  }

  /**
   * Whether a pointer crossing between two elements stayed on one mark: a
   * marker's shape and its hit circle, an arc and its hit path, a pixel map's
   * dots and the outline under them. Crossing inside a mark is not leaving it,
   * and treating it as leaving clears the hover and sets it again, which blinks
   * the tooltip once per dot as a pointer moves across a pixel map.
   */
  private _staysOnMark(mark: ResolvedMark, other: EventTarget | null): boolean {
    const next = this._markAt(other as Element | null)
    return !!next && next.series === mark.series && next.markKey === mark.markKey
  }

  private _markAt(hit: Element | null): ResolvedMark | null {
    if (!hit?.getAttribute) return null

    // A shaped mark is a group holding a path, a label and a hit circle, so the
    // pointer lands on a child. Walk up to whichever element carries the data.
    const target = hit.getAttribute('data-series')
      ? hit
      : (hit.closest?.('[data-series]') as Element | null)
    if (!target) return null

    const seriesId = target.getAttribute('data-series')
    const itemAttr = target.getAttribute('data-item')
    if (!seriesId || itemAttr == null) return null

    // Endpoint dots belong to their arc series but carry no data of their own.
    const ownerId = seriesId.endsWith('-ends') ? seriesId.slice(0, -5) : seriesId
    const series = this.renderTargets.find((s) => s.id === ownerId)
    if (!series || seriesId.endsWith('-ends')) return null

    const item = Number(itemAttr)
    const seriesIndex = series.index

    if (series.kind === 'features') {
      const feature = this.geo?.features[item]
      return feature ? this._featureMark(series, feature) : null
    }

    // Clusters are not data rows: they stand for a set of them.
    const clusterAttr = target.getAttribute('data-cluster')
    if (clusterAttr != null && series instanceof MarkerSeries) {
      const cluster = series.clusterAt(Number(clusterAttr))
      if (!cluster) return null
      return {
        series,
        seriesIndex,
        key: `cluster-${clusterAttr}`,
        name: series.describeCluster(cluster),
        value: cluster.count,
        datum: cluster.members.map((m) => series.itemAt(m)?.datum),
        anchor: cluster.world,
        markKey: `cluster-${clusterAttr}`,
        cluster,
      }
    }

    // A bin is not a data row either: it stands for the points inside a patch of
    // the map, so what it reports is the aggregate, and its datum is the members.
    if (series instanceof HexbinSeries) {
      const bin = series.binAt(item)
      if (!bin) return null
      const key = `${bin.q},${bin.r}`
      return {
        series,
        seriesIndex,
        key,
        name: series.legendTitle(),
        value: series.valueOf(bin),
        datum: bin.members.map((m) => series.itemAt(m)?.datum),
        anchor: bin.world,
        markKey: key,
        bin,
      }
    }

    return this._itemMark(series as ItemSeries, item)
  }

  private _featureMark(series: AnySeries, feature: NormalizedFeature): ResolvedMark | null {
    if (series.kind !== 'features') return null
    return {
      series,
      seriesIndex: series.index,
      key: feature.key,
      name: feature.name,
      value: series.valueFor(feature),
      datum: series.datumFor(feature),
      properties: feature.properties,
      anchor: this._featureAnchor(series, feature),
      feature,
      markKey: feature.key || feature.index,
    }
  }

  /**
   * Where a feature's tooltip sits when it is not following the pointer: its
   * label anchor, raised to the top of its columns when it has any, and by the
   * lift a hover or focus gives them, so the tooltip points at what the reader
   * sees rather than at the ground under it.
   */
  private _featureAnchor(series: AnySeries, feature: NormalizedFeature): WorldPoint | undefined {
    const world = this.anchors.get(feature.index)?.world
    // On a globe the spikes lean every way from the region, so there is no
    // one top to rise to, and the tooltip stays on the region.
    if (!world || !(series instanceof PixelSeries) || !series.columns || series.radial) return world
    const rise = series.drawnHeightFor(feature) + this._liftHeight()
    return rise > 0 ? [world[0], world[1] - rise] : world
  }

  private _itemMark(series: ItemSeries, item: number): ResolvedMark | null {
    const mark = series.itemAt(item)
    if (!mark) return null
    return {
      series,
      seriesIndex: series.index,
      key: mark.key,
      name: mark.name,
      value: mark.value,
      datum: mark.datum,
      // A spike's tooltip points at its tip, which is where the reader's eye
      // is. Worked out at the zoom now, since the spike keeps its length on
      // screen while the ground under it scales.
      anchor:
        series instanceof SpikeSeries
          ? series.tipOf(mark as never, this.viewport.camera.k || 1)
          : mark.anchor,
      markKey: markKeyOf(mark),
    }
  }

  private _handleMarkPointerOver(event: Event): void {
    const mark = this._resolveMark(event)
    if (!mark) return
    if (this._staysOnMark(mark, (event as PointerEvent).relatedTarget)) return
    // While a proximity hover owns the pointer, crossing into a feature
    // underneath must not steal it: the reader is still inside the nearby
    // mark's catchment, and the tooltip they are reading belongs to it. A
    // direct hit on any other mark takes ownership instead, and has to clear
    // the proximity hover itself: the usual pointerout cannot do it, because a
    // proximity-hovered mark is not under the pointer, so there is no element
    // to leave.
    if (this._proximity && mark.series.kind === 'features') return
    if (this._proximity) {
      this._proximity = null
      this._clearHover()
    }
    // A touch hover outlives its tap (see `_handleMarkPointerOut`), so the mark
    // tapped before this one can still hold it, darkened fill and all.
    if (this.hovered) this._clearHover()
    this._setHover(mark)
    this._touchHover = (event as PointerEvent).pointerType === 'touch'
    this.emit(mark.feature ? 'featureHover' : 'markHover', this._eventPayload(mark) as never)
  }

  private _handleMarkPointerMove(event: Event): void {
    if (!this.tooltip?.visible || this.config.tooltip.followCursor === false) return
    if (!this._resolveMark(event)) return
    this.tooltip.move(pointerPosition(this.plot as HTMLElement, event as MouseEvent))
  }

  private _handleMarkPointerOut(event: Event): void {
    // A finger that lifts cannot go on hovering, so touch gets pointerout straight
    // after pointerup on every tap. That is not the reader leaving the region, and
    // clearing here flashed the tooltip for a frame and hid it before it could be
    // read. `_handleTouchPointer` decides when a touch hover is over instead.
    if ((event as PointerEvent).pointerType === 'touch') return
    const mark = this._resolveMark(event)
    if (!mark) return
    if (this._staysOnMark(mark, (event as PointerEvent).relatedTarget)) return
    if (this._proximity) return
    this._clearHover()
  }

  private _handleMarkClick(event: Event): void {
    // The click that ends a drag is not a click on whatever the pointer happened
    // to be over: panning the map or dragging a selection box across a feature
    // must not also select or drill into it.
    if (this.zoomPan?.shouldSwallowClick()) return

    const mark = this._resolveMark(event)
    if (!mark) return
    this._activateMark(mark)
  }

  /** Act on a resolved mark, exactly as a direct click on it does. */
  private _activateMark(mark: ResolvedMark): void {
    // Clicking a cluster means "show me what is in there", so fly to its members
    // rather than selecting an aggregate that is not a data row.
    if (mark.cluster && mark.series instanceof MarkerSeries) {
      this.emit('clusterClick', this._eventPayload(mark) as never)
      if (mark.series.clusterOptions.zoomOnClick !== false) {
        this._zoomToCluster(mark.cluster)
        return
      }
      return
    }

    // A feature on a series with a drilldown means "go deeper", so it does not
    // also toggle selection: the key would belong to a level that is about to
    // disappear. The click event still fires first, before anything moves.
    const drilldown = mark.feature && isFeatureSeries(mark.series) ? drilldownOf(mark.series) : null
    if (drilldown && mark.feature && isFeatureSeries(mark.series)) {
      this.emit('featureClick', this._eventPayload(mark) as never)
      void this._drill(mark.feature, mark.series, drilldown)
      return
    }

    if (this.config.interaction.selection?.enabled !== false) this.toggleSelection(mark.key)
    this.emit(mark.feature ? 'featureClick' : 'markClick', this._eventPayload(mark) as never)
  }

  // --- proximity (the "voronoi" hit layer) -----------------------------------

  /**
   * The nearest point mark within the proximity radius of a screen position.
   *
   * Computed, not rendered: an actual DOM Voronoi layer would swallow pointer
   * events for the entire plot, taking features and arcs with it, and would
   * need rebuilding every time clustering or the camera changed. Resolving
   * nearest-within-a-threshold keeps the property that matters (near a small
   * mark, the nearest mark wins, exactly where its Voronoi cell would) and
   * leaves the rest of the map to its own handlers.
   *
   * Distances compare in world space, which is safe because the camera scale
   * is uniform: nearest in world is nearest on screen, and a screen radius
   * divides by `k` to become a world radius.
   */
  private _resolveNearest(point: ScreenPoint): ResolvedMark | null {
    const cfg = this.config.interaction.nearest ?? {}
    if (cfg.enabled === false) return null

    const k = this.viewport.camera.k || 1
    const maxWorld = (cfg.radius ?? 20) / k
    const pointer = this.viewport.screenToWorld(point)

    let best: {
      series: BubbleSeries | MarkerSeries | SpikeSeries
      item: number
      cluster: number
      d2: number
    } | null = null
    const consider = (
      series: BubbleSeries | MarkerSeries | SpikeSeries,
      item: number,
      cluster: number,
      world: WorldPoint,
      to?: WorldPoint,
    ) => {
      const d2 = to ? segmentDistance2(pointer, world, to) : distance2(pointer, world)
      if (!best || d2 < best.d2 || (to && d2 === best.d2)) best = { series, item, cluster, d2 }
    }

    for (const series of this.renderTargets) {
      if (series instanceof SpikeSeries) {
        // A spike is a line from its base to its tip, so a pointer beside a
        // tall spike's middle is near it, however far it is from the base.
        // In paint order with ties to the later, the spike in front.
        for (const s of series.segments(k)) consider(series, s.item, -1, s.from, s.to)
      } else if (series instanceof BubbleSeries) {
        series.items.forEach((item, i) => {
          // The same skip rule as symbols(): what was not drawn cannot be hit.
          if (item.world && item.radius != null) consider(series, i, -1, item.world)
        })
      } else if (series instanceof MarkerSeries) {
        // The cluster view at the current zoom is what is on screen, so it is
        // what proximity resolves to: members of a standing cluster are not
        // individually hittable while it stands in for them.
        series.clusters(k).forEach((cluster, ci) => {
          if (cluster.count === 1) consider(series, cluster.members[0], -1, cluster.world)
          else consider(series, -1, ci, cluster.world)
        })
      }
    }

    if (!best) return null
    const { series, item, cluster, d2 } = best as {
      series: BubbleSeries | MarkerSeries | SpikeSeries
      item: number
      cluster: number
      d2: number
    }
    if (d2 > maxWorld * maxWorld) return null

    if (cluster >= 0 && series instanceof MarkerSeries) {
      const c = series.clusterAt(cluster)
      if (!c) return null
      return {
        series,
        seriesIndex: series.index,
        key: `cluster-${cluster}`,
        name: series.describeCluster(c),
        value: c.count,
        datum: c.members.map((m) => series.itemAt(m)?.datum),
        anchor: c.world,
        markKey: `cluster-${cluster}`,
        cluster: c,
      }
    }

    return this._itemMark(series, item)
  }

  /**
   * The proximity pass, on every pointer move over the plot.
   *
   * Direct hits on point and path marks keep precedence, because z-order is
   * meaningful where marks overlap: the small bubble painted on top of a large
   * one must win when the pointer is actually on it. Features and empty
   * basemap yield to a nearby point mark, because on the most common combined
   * map (bubbles over a choropleth) everything near a bubble is over some
   * feature, and a proximity assist that only worked over blank ocean would
   * not be one.
   */
  private _handleSurfacePointerMove(event: Event): void {
    if (!this.plot) return
    const point = pointerPosition(this.plot, event as MouseEvent)
    const direct = this._resolveMark(event)
    if (direct && direct.series.kind !== 'features') {
      // A real mark is under the pointer; its own handlers own hover.
      this._proximity = null
      return
    }

    const near = this._resolveNearest(point)

    if (near) {
      const same =
        this._proximity &&
        this._proximity.seriesId === near.series.id &&
        this._proximity.markKey === near.markKey
      if (!same) {
        this._clearHover()
        this._setHover(near)
        this.emit('markHover', this._eventPayload(near) as never)
        this._proximity = { seriesId: near.series.id, markKey: near.markKey }
      } else if (this.tooltip?.visible && this.config.tooltip.followCursor !== false) {
        this.tooltip.move(point)
      }
      return
    }

    if (this._proximity) {
      this._proximity = null
      this._clearHover()
      // Hand hover back to whatever the pointer is actually over: drifting out
      // of a bubble's catchment while over a country resumes that country's
      // tooltip rather than leaving nothing. No pointerover will refire for
      // it, because the pointer never left the feature's element.
      if (direct) {
        this._setHover(direct)
        this.emit('featureHover', this._eventPayload(direct) as never)
      }
      return
    }
  }

  private _handleSurfacePointerLeave(): void {
    if (this._proximity) {
      this._proximity = null
      this._clearHover()
    }
  }

  /**
   * Capture-phase click companion to the proximity pass, so that what the
   * tooltip shows is what the click acts on: a click that hover attributed to
   * a nearby bubble must not select the feature underneath instead.
   */
  private _handleSurfaceClick(event: Event): void {
    if (!this.plot) return
    // `shouldSwallowClick` is one-shot, so having consumed it this handler
    // must also stop the event: letting it bubble on would hand the layer
    // handlers a drag-end click with the swallow flag already spent.
    if (this.zoomPan?.shouldSwallowClick()) {
      event.stopPropagation()
      return
    }
    const point = pointerPosition(this.plot, event as MouseEvent)
    const direct = this._resolveMark(event)
    if (direct && direct.series.kind !== 'features') return

    // Proximity outranks geometry, so a click near a small bubble acts on the
    // bubble rather than on the country underneath it.
    const near = this._resolveNearest(point)
    if (near) {
      event.stopPropagation()
      // A tap has no hover of its own to attribute it with, so the tooltip it
      // leaves up would otherwise name the feature under the finger while the
      // tap acted on the point mark beside it. Set before acting, not after:
      // a cluster's click zooms it apart, at once under reduced motion, and the
      // camera move that ends a touch hover has to find this one to end. Set
      // afterwards, it pinned a tooltip to a cluster that no longer existed.
      if (this._touchInput) {
        this._clearHover()
        this._setHover(near)
        this._touchHover = true
      }
      this._activateMark(near)
    }
  }

  /**
   * End a touch hover when the reader does something other than tap a mark.
   *
   * Touch hovers outlive their tap (see `_handleMarkPointerOut`), so this is what
   * takes one down: a finger going down on anything but a mark (empty map, the
   * zoom buttons), or moving far enough to be a drag or a pinch rather than a
   * wobbly tap. A tap on another mark needs nothing here, because its pointerover
   * has already moved the hover. The view moving afterwards ends it too, in
   * `_onCameraChange`, since the tooltip would no longer sit on its mark.
   */
  private _handleTouchPointer(event: Event): void {
    const pointer = event as PointerEvent
    if (pointer.type === 'pointerdown') this._touchInput = pointer.pointerType === 'touch'
    if (pointer.pointerType !== 'touch' || !this.plot) return

    if (pointer.type === 'pointerup' || pointer.type === 'pointercancel') {
      this._touch = null
      return
    }

    const at = pointerPosition(this.plot, pointer)
    if (pointer.type === 'pointerdown') {
      this._touch = { last: at, travel: 0 }
      if (this._touchHover && !this._resolveMark(event)) this._clearHover()
      return
    }

    if (!this._touch) return
    // Measured the way ZoomPan measures a drag, so the tap it lets through as a
    // click is exactly the tap that keeps its tooltip.
    this._touch.travel +=
      Math.abs(at[0] - this._touch.last[0]) + Math.abs(at[1] - this._touch.last[1])
    this._touch.last = at
    if (this._touchHover && this._touch.travel > TAP_SLOP) this._clearHover()
  }

  private _handleKeyDown(event: KeyboardEvent): void {
    if (this._handleStoryKey(event)) return
    if (this._handleZoomKey(event)) return
    if (event.key !== 'Escape') return

    // A box being dragged is the most immediate thing Escape can abandon, so it
    // wins over climbing a level.
    if (this.zoomPan?.cancelSelectBox()) {
      event.stopPropagation()
      event.preventDefault()
      return
    }

    if (!this._drillStack.length) return
    // Capture phase, so this beats the a11y handler's "leave the map" Escape.
    // With somewhere to go back to, Escape means "up one level"; at the top level
    // this returns early and the a11y meaning stands.
    event.stopPropagation()
    event.preventDefault()
    void this.drillUp()
  }

  /**
   * PageDown and PageUp step a story on, and back.
   *
   * Only in a story the reader steps through: in a scroll story the page owns
   * those keys, and taking them would stop the reader scrolling the narrative.
   * Only with focus on the map surface or the story's controls, the same test
   * the zoom keys use, so a PageDown in a host's own input inside the
   * container scrolls that input. There is no key on the document: two maps on
   * one page must never both answer it. At an end of a story that does not
   * loop there is nowhere to go, and the key is left to the page.
   *
   * @returns Whether the key was consumed.
   */
  private _handleStoryKey(event: KeyboardEvent): boolean {
    const story = this.story
    if (!story || this._scrollStory()) return false
    if (event.key !== 'PageDown' && event.key !== 'PageUp') return false
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
    const target = event.target as Element | null
    const onSurface =
      target === this.renderer?.root ||
      target === this.plot ||
      (target instanceof Element && target.closest('.apexmaps-story') !== null)
    if (!onSurface) return false
    const step = event.key === 'PageDown' ? 1 : -1
    let index = story.index + step
    if (index < 0 || index >= story.count) {
      if (!story.loop) return false
      index = (index + story.count) % story.count
    }
    event.preventDefault()
    event.stopPropagation()
    void story.request(index, 'keyboard')
    return true
  }

  /**
   * `+` and `-` zoom, and `0` returns the opening view.
   *
   * The keyboard path exists whether or not the controls are rendered, because a
   * host that hides them is styling the map, not opting its readers out of
   * navigating it. Only while the map surface itself holds focus: the container
   * listener is on the whole element, and a `-` typed into a host's own input
   * inside it is a character, not a gesture.
   *
   * @returns Whether the key was consumed.
   */
  private _handleZoomKey(event: KeyboardEvent): boolean {
    if (this._interactionOptions().zoom?.enabled === false) return false
    if (event.metaKey || event.ctrlKey || event.altKey) return false

    const target = event.target as Element | null
    const onSurface =
      target === this.renderer?.root ||
      target === this.plot ||
      (target instanceof Element && target.closest('.apexmaps-zoom') !== null)
    if (!onSurface) return false

    // `=` and `_` are the unshifted keys `+` and `-` share, so a reader who does
    // not hold shift still zooms.
    const { key } = event
    const direction = key === '+' || key === '=' ? 1 : key === '-' || key === '_' ? -1 : 0
    if (direction === 0 && key !== '0') return false

    event.preventDefault()
    event.stopPropagation()
    if (direction === 0) void this.resetView()
    else this._zoomStep(direction as 1 | -1)
    return true
  }

  /**
   * Frame a cluster's members.
   *
   * Members that share a position give a zero-size box, which would ask the camera
   * for infinite zoom, so that case steps in by a fixed factor instead.
   */
  private _zoomToCluster(cluster: Cluster): void {
    if (!this.camera) return
    const [[x0, y0], [x1, y1]] = cluster.bounds

    // Members sharing a position give a zero-size box, which would ask the camera
    // for infinite zoom. Padding it by a fixed number of screen pixels, converted
    // to world units at the current scale, keeps one code path and lands on a
    // sensible zoom instead.
    const spread = Math.max(x1 - x0, y1 - y0)
    const pad = spread < 1e-6 ? 40 / Math.max(this.viewport.camera.k, 1e-9) : 0

    this.camera.fitBounds(
      [
        [x0 - pad, y0 - pad],
        [x1 + pad, y1 + pad],
      ],
      { padding: 60, maxZoom: 64 },
    )
  }

  // --- drilldown ------------------------------------------------------------

  /** Levels below the top level currently displayed. */
  get drillDepth(): number {
    return this._drillStack.length
  }

  /**
   * Drill into a feature by key, exactly as a click on it would.
   *
   * @returns Whether a deeper level was entered. False means the drilldown
   *   declined: no such feature, no `drilldown` configured, the child map is the
   *   one already on screen, or no child feature belongs to this parent. Each
   *   case explains itself in the dev-mode diagnostics.
   */
  async drillTo(key: string): Promise<boolean> {
    const feature = this.geo?.features.find((f) => f.key === key)
    if (!feature) return false
    const series = this.renderTargets.find(
      (s): s is FeatureSeries => isFeatureSeries(s) && !!drilldownOf(s),
    )
    const options = series ? drilldownOf(series) : null
    if (!series || !options) return false
    return this._drill(feature, series, options)
  }

  /**
   * Climb back out. `levels` of `Infinity` returns to the top.
   *
   * Synchronous work, awaited only for the camera move: the geometry for each
   * level above is still held, so going back never refetches or re-ingests.
   */
  drillUp(levels = 1): Promise<boolean> {
    return this._climb(levels)
  }

  /** `drillUp`, with the level-change options a story passes. */
  private _climb(levels: number, change: LevelChangeOptions = {}): Promise<boolean> {
    if (this._destroyed || this._drilling || !this._drillStack.length) {
      return Promise.resolve(false)
    }
    const steps = Math.min(Math.max(1, Math.floor(levels) || 1), this._drillStack.length)
    this._drilling = true
    const level = ++this._levelChange
    const keys = this._drillKeys().slice(0, this._drillStack.length - steps)
    const done = this._climbBody(steps, change, level)
    // A climb with nothing to ease is over already, and must not be left
    // looking as if it were still on its way.
    if (level === this._levelChange && this._drilling) this._levelInFlight = { keys, done }
    return done
  }

  private async _climbBody(
    steps: number,
    { motion = 'full', settle = true, announce = true }: LevelChangeOptions,
    level: number,
  ): Promise<boolean> {
    // A fading copy another change left behind shows a level two swaps ago.
    this._releaseLevel()
    try {
      let frame = this._drillStack.pop() as DrillFrame
      for (let i = 1; i < steps; i++) {
        this.drillPath.pop()
        frame = this._drillStack.pop() as DrillFrame
      }
      this.drillPath.pop()

      const animate = motion !== 'cut' && this._animateLevels()
      const cameFrom = frame.key

      // The rect the level being left occupies right now, measured before its
      // projection goes away. Wherever the reader had moved to inside the child
      // level, that is where the climb out starts from.
      const leftRect = animate ? this._screenRectOf(this.geo?.collection) : null
      if (animate) this._captureLevel()

      this._restoreLevel(frame)

      // Frame where the reader just was, then pull back out to where they left
      // the camera: the reverse of the move that brought them in, so the two
      // levels stay visually connected. Onto the rect rather than a fixed
      // padding, because the child was not necessarily sitting at its own fit.
      if (leftRect) {
        const feature = this.geo?.features.find((f) => f.key === cameFrom)
        const entry = feature
          ? this._cameraForRect(
              this.viewport.measure({
                type: 'Feature',
                geometry: feature.geometry,
                properties: {},
              }),
              leftRect,
            )
          : null
        if (entry) this.viewport.camera = entry
      }
      this._ghost?.anchor(this.viewport.camera)

      this._buildSeries()
      this._draw()
      this.renderer?.applyCamera()
      this._renderBreadcrumb()
      this._reportDiagnostics()

      // Taken now, while this is the level on screen: by the time a stopped ease
      // resolves, something newer may have moved the map on.
      const payload = { to: this.mapId, depth: this._drillStack.length, instance: this }
      if (animate && this.camera) {
        this._ghost?.fade(LEVEL_TRANSITION)
        if (!settle) {
          // The caller moves the camera on from the handoff itself, and the copy
          // rides that move out, so it is released by time rather than by an ease.
          this._holdLevel(LEVEL_TRANSITION)
        } else {
          this._pendingClimb = () => this.emit('drillup', payload)
          await this.camera.easeTo({
            ...frame.camera,
            duration: LEVEL_TRANSITION,
            ease: 'cubicOut',
          })
          // The map can be torn down while the camera eases; announcing or
          // emitting for it then would hand listeners a destroyed instance.
          if (this._destroyed) return false
          // Aborted mid-ease. The climb had already happened, so it still
          // reports true, and the abort has emitted its event; announcing it now
          // would talk over whatever replaced it.
          if (level !== this._levelChange) return true
          this._pendingClimb = null
        }
      }

      if (announce) this.a11y?.announce(this._drillAnnouncement())
      this.emit('drillup', payload)
      return true
    } finally {
      this._finishLevel(level)
    }
  }

  /**
   * Replace the map with a deeper level, scoped to one feature.
   *
   * The two halves are deliberately ordered: geometry starts loading immediately
   * but the camera move runs first, so a cold child pack downloads while the
   * reader watches the parent feature fill the frame, and the swap then happens
   * between two views of the same geography at the same size. Ordering it the
   * other way makes the click feel unresponsive for as long as the fetch takes.
   */
  private async _drill(
    feature: NormalizedFeature,
    series: FeatureSeries,
    options: DrilldownOptions,
    change: LevelChangeOptions = {},
  ): Promise<boolean> {
    // Not while a map change is loading: the level on screen is about to be
    // replaced, and a drill that landed first would leave the drill trail and
    // `geo.map` describing a level the incoming map then draws over.
    const mapChanging = this._mapChangeLoading !== 0 && this._mapChangeLoading === this._geoLoad
    if (this._destroyed || this._drilling || mapChanging || !this.geo || !this.renderer) {
      return false
    }

    const context: DrilldownContext = {
      key: feature.key,
      name: feature.name,
      datum: series.datumFor(feature),
      properties: feature.properties,
      depth: this._drillStack.length + 1,
      from: this.mapId,
    }
    const target = typeof options.map === 'function' ? options.map(context) : options.map
    if (!target) return false

    if (this._isCurrentMap(target)) {
      this.warnings.push(
        `drilldown from "${feature.key}" was declined: its child map is the one already on screen. ` +
          'Use the function form of drilldown.map to choose a different map per level, or return null to stop.',
      )
      this._reportDiagnostics()
      return false
    }

    this._drilling = true
    const level = ++this._levelChange
    const keys = [...this._drillKeys(), feature.key]
    const done = this._drillBody(feature, series, options, target, context, change, level)
    if (level === this._levelChange && this._drilling) this._levelInFlight = { keys, done }
    return done
  }

  /** The body of `_drill`, once it has decided to go ahead as level change `level`. */
  private async _drillBody(
    feature: NormalizedFeature,
    series: FeatureSeries,
    options: DrilldownOptions,
    target: MapSource,
    context: DrilldownContext,
    { motion = 'full', settle = true, announce = true }: LevelChangeOptions,
    level: number,
  ): Promise<boolean> {
    // A fading copy another change left behind shows a level two swaps ago.
    this._releaseLevel()
    const camera: CameraState = { ...this.viewport.camera }
    // A map change through `updateOptions` while the child loads makes this drill
    // stale, in the same way it makes an older map change stale. So does a newer
    // level change, or an abort, which is what `_levelChange` counts.
    const token = this._geoLoad
    const current = () => !this._destroyed && token === this._geoLoad && level === this._levelChange
    const renderer = this.renderer as SvgRenderer

    try {
      const loading = resolveMap(target)
      // Handled where it is awaited below; this only keeps a drill abandoned
      // before that point from leaving an unhandled rejection behind.
      loading.catch(() => {})
      if (motion !== 'cut' && options.animate !== 'none') {
        await this.frameFeature(feature.key, {
          padding: 24,
          duration: 320,
          transition: 'ease',
        })
      }

      // The camera move and the pack fetch both cross the event loop, and the
      // reader can navigate away mid-flight. A destroyed map must not swap in
      // the child level; see the guard in render() for the full failure mode.
      if (!current()) return false

      let resolved: Awaited<ReturnType<typeof resolveMap>>
      try {
        resolved = await loading
      } catch (error) {
        if (!current()) return false
        this.camera?.jumpTo(camera)
        this.warnings.push(
          `drilldown into "${feature.key}" failed: ${(error as Error).message ?? String(error)}`,
        )
        this._reportDiagnostics()
        return false
      }

      if (!current()) return false

      const meta = resolved.meta ?? (resolved.id ? mapMeta(resolved.id) : undefined)
      const ingested = this._ingest(resolved.data, meta)
      const scoped = scopeToParent(ingested, feature.key, options)

      if (!scoped.count) {
        // Landing on an empty map is worse than not drilling: the reader loses the
        // level they were reading and gets nothing in exchange.
        this.camera?.jumpTo(camera)
        this.warnings.push(`drilldown into "${feature.key}" was cancelled: ${scoped.note}`)
        this._reportDiagnostics()
        return false
      }

      const animate = motion !== 'cut' && this._animateLevels()

      // Where the parent feature sits on screen, measured while its projection is
      // still the live one. The child level covers the same geography, so this
      // rect is what the swap hands over: the child lands exactly on it instead
      // of on its own fit, and eases to the fit from there.
      const parentRect = animate
        ? this._screenRectOf({ type: 'Feature', geometry: feature.geometry, properties: {} })
        : null
      // The colour the child level develops out of. Taken off the rendered mark
      // rather than from the series, so it is what the reader is actually looking
      // at: they clicked the feature they were hovering, and hover is a darkened
      // fill written to the mark. The series is the fallback, and is also the
      // answer whenever there is no mark to read.
      const parentSeriesId = series.id
      const parentPath = renderer.pathFor(parentSeriesId, feature.key || feature.index)
      // `data-fill` first: a textured feature's `fill` is `url(#id)`, which is not
      // a colour a reveal can develop out of. The flat colour it was painted over
      // is, and it is the one the reader read the value off.
      const parentFill = animate
        ? (parentPath?.getAttribute('data-fill') ??
          parentPath?.getAttribute('fill') ??
          series.fillFor(feature))
        : null
      if (animate) this._captureLevel()

      this._drillStack.push({
        mapSource: this.userOptions.geo?.map,
        mapId: this.mapId,
        mapMeta: this.mapMeta,
        // Checked by `_drill` before this started, and only a level change
        // replaces it, which this is the current one of.
        geo: this.geo as NormalizedGeo,
        camera,
        key: feature.key,
        dorling: this._drawsDorling() ? this._dorling : null,
      })
      this.drillPath.push({
        key: feature.key,
        name: feature.name,
        mapId: resolved.id,
      })

      this._enterLevel({ mapSource: target, mapId: resolved.id, mapMeta: meta, geo: scoped.geo })
      // Each level is a Dorling of its own, computed from the child boundaries
      // just fitted, exactly as a first render of that level would draw it. The
      // clicked circle's place on screen is what the handoff below lands these
      // circles on, so the level grows out of the circle the reader clicked.
      // Solved cold: the parent's solve is of other regions, and it stays with
      // the frame above for the way back.
      this._dorling = null
      this._applyDorling()
      this.warnings.push(...ingested.warnings, `drilldown: ${scoped.note}`)

      // The child level is fitted to its own extent, so the camera it settles at
      // is neutral. Whatever zoom brought the reader here describes the parent
      // projection and is meaningless under the new fit.
      const settled: CameraState = { k: 1, x: 0, y: 0 }
      // Measured on what is drawn now: under a Dorling layout that is the circles
      // `_applyDorling` just solved, not the boundaries they stand for.
      const drawn = this.geo ?? scoped.geo
      const handoff = parentRect
        ? this._cameraForRect(this.viewport.measure(drawn.collection), parentRect)
        : null
      this.camera?.stop()
      this.viewport.camera = handoff ?? settled
      this._ghost?.anchor(this.viewport.camera)

      this._buildSeries()
      this._draw()
      renderer.applyCamera()
      this._renderBreadcrumb()
      this._reportDiagnostics()

      // Announced and emitted before the settle rather than after it: the
      // documented way to fetch a level's data is this event, and a handler that
      // only gets its turn once the motion has finished means the reader watches
      // the level arrive unstyled and colour itself in afterwards.
      if (announce) this.a11y?.announce(this._drillAnnouncement())
      this.emit('drilldown', {
        key: feature.key,
        name: feature.name,
        from: context.from,
        to: resolved.id,
        depth: this._drillStack.length,
        featureCount: scoped.count,
        instance: this,
      })
      // A handler that changed the map, moved to another level or tore the map
      // down has taken over, and the ripple and the settle below belong to a
      // level change that is no longer the current one.
      if (!current()) return true

      // After the event, not before: a handler that fills in this level's data
      // redraws it, and a redraw rewrites exactly the fills the reveal seeds. This
      // way it seeds whatever the level ended up being drawn as, whether that came
      // from the declarative data or from the handler.
      if (parentFill) this._revealLevel(parentSeriesId, parentFill)

      if (handoff && this.camera) {
        this._ghost?.fade(LEVEL_TRANSITION)
        // Not settling leaves the camera on the handoff for the caller to move on
        // from, and the copy to ride that move out: see `_climbBody`.
        if (!settle) this._holdLevel(LEVEL_TRANSITION)
        else await this.camera.easeTo({ ...settled, duration: LEVEL_TRANSITION, ease: 'cubicOut' })
      }
      return true
    } finally {
      this._finishLevel(level)
    }
  }

  /** Swap in a level's geometry, keeping `geo.map` honest for later updates. */
  private _enterLevel({
    mapSource,
    mapId,
    mapMeta: meta,
    geo,
  }: {
    mapSource: MapSource | null | undefined
    mapId?: string
    mapMeta?: MapMeta
    geo: NormalizedGeo
  }): void {
    // `userOptions` has to move with the level, not just `config`: every later
    // rebuild starts from `userOptions`, so leaving the parent id there would make
    // the next `updateOptions` call silently drill back up.
    this.userOptions = {
      ...this.userOptions,
      geo: { ...(this.userOptions.geo ?? {}), map: mapSource ?? undefined },
    }
    this.config = this._resolveConfig()
    this.mapId = mapId
    this.mapMeta = meta
    this.geo = geo
    // Selected keys belong to the level being left, so they are dropped rather
    // than carried into a level where they match nothing. The keyboard cursor is
    // an index into the level being left, so it is dropped for the same reason.
    this.selection.clear()
    if (this.a11y) this.a11y.cursor = -1
    this.warnings = []
    // What the options say is wrong is still wrong on the new level, the
    // story's warnings and its drivers' among them.
    this._warnUnimplemented()
    // A reveal still running belongs to the level being left, whose marks are
    // about to be pruned. Ending it here puts them back to what they were drawn
    // as first, so nothing is removed while holding a borrowed colour and nothing
    // survives holding an inline delay.
    this._reveal?.destroy()
    this._reveal = null
    // The same goes for a layout morph still in flight (a drill straight after
    // a toggle). It writes to marks the level change is about to prune, keeps
    // the labels hidden until it ends, and its end would clear whichever morph
    // the new level had started by then.
    this._morph?.destroy()
    this._morph = null
    this.labels?.destroy()
    this.annotations?.destroy()
    // The trail appears above the plot with the first level down and goes with
    // the last level up, and a percentage-height plot shares the container with
    // it. Drawn and measured before the fit, so the level is framed in the room
    // the trail leaves rather than overflowing the container by its height.
    this._renderBreadcrumb()
    this._measure()
    this._buildViewport()
    // A level change can change which gestures exist, because a pack can declare
    // itself `fixed` and turn zoom and pan off. Drilling from a hex layout into
    // real county boundaries has to give them back, and drilling the other way
    // has to take them away; neither is expressed in `interaction`, so nothing
    // else here would notice. Unconditional because a drill is a deliberate
    // navigation: there is no gesture in flight worth preserving across it.
    this._attachInteraction()
  }

  private _resetDrill(): void {
    if (!this._drillStack.length) return
    this._drillStack.length = 0
    this.drillPath.length = 0
    this.breadcrumb?.destroy()
  }

  /**
   * Put a level above back on screen as it was left: the same geometry, the
   * same camera, and under a Dorling layout the same circles, with no solve.
   *
   * Unless the layout was switched between the boundaries and their circles
   * while the reader was below this level (see `updateOptions`). Then the
   * level comes back in the representation on screen now, because a trail that
   * climbed from circles into boundaries would read as the toggle undoing
   * itself. Both directions need no fetch: the boundaries are held with the
   * circles they were solved from, and circles are computed from boundaries.
   * The camera is kept either way, since the circles are drawn on the
   * boundaries' pixels.
   */
  private _restoreLevel(frame: DrillFrame): void {
    const wantsDorling = layoutKind(this.config.geo?.layout) === 'dorling'
    const held = frame.dorling
    const base = held && !wantsDorling ? held.seeding.base : null
    this._enterLevel({
      mapSource: frame.mapSource,
      mapId: base ? base.id : frame.mapId,
      mapMeta: base ? base.meta : frame.mapMeta,
      geo: base ? base.geo : frame.geo,
    })
    this._dorling = wantsDorling ? held : null
    // Sized from the series as they stand, which at this point are usually
    // still the level being left: the circles start on the floor and grow
    // when the `drillup` handler puts this level's data back.
    if (wantsDorling && !held) this._applyDorling()
    this.camera?.stop()
    this.viewport.camera = { ...frame.camera }
  }

  private _isCurrentMap(target: MapSource): boolean {
    if (typeof target !== 'string') return target === this.config.geo.map
    if (target === this.mapId) return true
    const packId = this.mapMeta?.packId
    return !!packId && mapMeta(target)?.packId === packId
  }

  private _drilldownOptions(): DrilldownOptions | null {
    for (const series of this.renderTargets) {
      const options = drilldownOf(series)
      if (options) return options
    }
    return null
  }

  private _drillAnimation(): 'zoom' | 'none' {
    return this._drilldownOptions()?.animate ?? 'zoom'
  }

  /** Whether a level change animates: the author's option and the reader's setting. */
  private _animateLevels(): boolean {
    return this._drillAnimation() !== 'none' && !prefersReducedMotion()
  }

  /**
   * The screen rect a GeoJSON object occupies under the live projection and
   * camera. Null when the object projects to nothing, which is a clipped feature
   * on a globe or an empty collection.
   */
  private _screenRectOf(object: unknown): ScreenRect | null {
    const bounds = object ? this.viewport.measure(object) : null
    if (!bounds) return null
    const [ax, ay] = this.viewport.worldToScreen(bounds[0])
    const [bx, by] = this.viewport.worldToScreen(bounds[1])
    return [
      [Math.min(ax, bx), Math.min(ay, by)],
      [Math.max(ax, bx), Math.max(ay, by)],
    ]
  }

  /**
   * The camera that lands a world-space box on a given screen rect.
   *
   * Expressed as padding because that is exactly what it is: "fit this box into
   * that rect" is `cameraForBounds` with the rect's insets as the padding, which
   * keeps one implementation of the fit arithmetic rather than a second one that
   * can disagree with it.
   */
  private _cameraForRect(bounds: WorldBounds | null, rect: ScreenRect): CameraState | null {
    if (!bounds) return null
    return this.viewport.cameraForBounds(bounds, {
      padding: {
        left: rect[0][0],
        top: rect[0][1],
        right: this.viewport.width - rect[1][0],
        bottom: this.viewport.height - rect[1][1],
      },
    })
  }

  /**
   * Copy the level about to be replaced, so it can fade out over the one
   * replacing it. See `renderers/LevelGhost` for why a camera move alone cannot
   * cover the swap.
   */
  private _captureLevel(): void {
    this._releaseLevel()
    // An SVG clone is DOM proportional to the outgoing mark count, held for the
    // length of the transition. Past the full motion budget there is no fade,
    // which is the same trade the budget already makes for every other
    // animation on the map.
    const budget = motionBudget(this._markCount())
    this._ghost = LevelGhost.capture({
      plot: this.plot,
      svg: this.renderer?.root ?? null,
      cloneSvg: budget.properties === 'all',
    })
  }

  /**
   * Drop the copy. Called from the `finally` of both level changes, so the DOM is
   * back to one level per map by the time either promise resolves and a caller
   * counting marks never sees two.
   */
  private _releaseLevel(): void {
    if (this._ghostTimer !== null) clearTimeout(this._ghostTimer)
    this._ghostTimer = null
    this._ghost?.destroy()
    this._ghost = null
  }

  /** Release the copy after `ms`, for a level change that hands its camera on. */
  private _holdLevel(ms: number): void {
    if (this._ghostTimer !== null) clearTimeout(this._ghostTimer)
    this._ghostTimer = setTimeout(() => {
      this._ghostTimer = null
      this._releaseLevel()
    }, ms)
  }

  /**
   * The tail of level change `level`, from its `finally`. Only while it is still
   * the current one: a superseded change has handed the lock, the copy and the
   * in-flight record to whatever replaced it, and releasing them here would
   * take a newer change's copy off screen mid-fade, or free its lock.
   */
  private _finishLevel(level: number): void {
    if (level !== this._levelChange) return
    // A held copy is still fading, on a timer of its own.
    if (this._ghostTimer === null) this._releaseLevel()
    this._drilling = false
    this._levelInFlight = null
  }

  /**
   * Stop the level change in flight wherever it got to, so a newer one can start
   * at once.
   *
   * Before a drill commits nothing has changed: the live level is the one it
   * started from, and its continuation wakes to a stale number and returns
   * without touching the map or emitting anything. After the commit, the level
   * has changed and stays changed; only its settle, its copy and its ripple are
   * cut short, each landing where it was going. A climb is committed as soon as
   * it starts, so its `drillup` is emitted here rather than lost.
   *
   * The public drill calls keep refusing while a level change runs. This is the
   * internal way past that, for a caller (a story scene) whose newest request
   * is the only one that matters.
   */
  private _abortLevelChange(): void {
    this._levelChange++
    this._drilling = false
    this._levelInFlight = null
    this.camera?.stop()
    this._releaseLevel()
    this._endReveal()
    const owed = this._pendingClimb
    this._pendingClimb = null
    // Last, once the map is consistent, since a listener may act on it.
    owed?.()
  }

  /** The keys of the levels drilled into, outermost first. */
  private _drillKeys(): string[] {
    return this.drillPath.map((level) => level.key)
  }

  /**
   * Drill to an absolute trail of keys from the top level, from wherever the map
   * is, and resolve with the trail it reached.
   *
   * It climbs to the longest prefix the live trail shares with `keys` in one
   * step, then drills each remaining key through the same code as a click, so
   * `drilldown.map` functions, scoping and the `drilldown` event all behave as
   * they do for a reader. Only the last level change animates; the ones on the
   * way are cuts, because a reader shown each in turn would be watching the
   * route rather than the destination.
   *
   * Latest wins. A call heading to the same trail as the one in flight joins it
   * and then finishes whatever it left undone, and one heading anywhere else
   * aborts it. A key that declines (absent at its level, or a drilldown that
   * says no) stops the descent at the deepest level reached, and says why in
   * the diagnostics.
   *
   * @param alive Checked after every await; once false the walk stops where it is.
   */
  private async _drillToPath(
    keys: readonly string[],
    change: LevelChangeOptions = {},
    alive: () => boolean = () => true,
  ): Promise<string[]> {
    const target = keys.slice()
    const joined = this._pathRun
    if (joined && sameKeys(joined.keys, target)) {
      // The token this call would have superseded. A newer call made while it
      // waits takes the next one, and this call, being older, then has to leave
      // the map to it rather than walk back to its own trail.
      const waitedOn = this._pathToken
      await joined.done
      if (this._destroyed || !alive() || this._pathToken !== waitedOn) return this._drillKeys()
    }

    const token = ++this._pathToken
    const live = () => !this._destroyed && token === this._pathToken && alive()
    const done = this._walkPath(target, change, live)
    const run = { keys: target, done }
    this._pathRun = run
    try {
      return await done
    } finally {
      if (this._pathRun === run) this._pathRun = null
    }
  }

  private async _walkPath(
    target: string[],
    { motion = 'full', settle = true, announce = true }: LevelChangeOptions,
    live: () => boolean,
  ): Promise<string[]> {
    // A layout on its way decides the level the trail starts from.
    if (this._layoutRun) {
      await this._layoutRun.done
      if (!live()) return this._drillKeys()
    }
    const inFlight = this._levelInFlight
    if (inFlight && sameKeys(inFlight.keys, target)) {
      await inFlight.done
      if (!live()) return this._drillKeys()
    } else if (this._drilling) {
      this._abortLevelChange()
    }

    const from = this._drillKeys()
    let common = 0
    while (common < from.length && common < target.length && from[common] === target[common]) {
      common++
    }
    const descend = target.slice(common)

    if (from.length > common) {
      await this._climb(from.length - common, {
        motion: descend.length ? 'cut' : motion,
        settle: descend.length ? false : settle,
        announce,
      })
      if (!live()) return this._drillKeys()
    }

    for (let i = 0; i < descend.length; i++) {
      const key = descend[i]
      const last = i === descend.length - 1
      const feature = this.geo?.features.find((f) => f.key === key)
      const series = this.renderTargets.find(
        (s): s is FeatureSeries => isFeatureSeries(s) && !!drilldownOf(s),
      )
      const options = series ? drilldownOf(series) : null
      const noted = this.warnings.length
      const entered =
        feature && series && options
          ? await this._drill(feature, series, options, {
              motion: last ? motion : 'cut',
              settle: last ? settle : false,
              announce,
            })
          : false
      if (!live()) break
      if (!entered) {
        // A drilldown that declined with a reason has reported it already.
        if (this.warnings.length > noted) break
        const reached = this._drillKeys()
        const why = !feature
          ? `"${key}" is not a feature of the level on screen`
          : !options
            ? 'no series on the level on screen has a drilldown'
            : `the drilldown from "${key}" declined`
        this.warnings.push(
          `drill path ${JSON.stringify(target)} stopped at ${JSON.stringify(reached)}: ${why}.`,
        )
        this._reportDiagnostics()
        break
      }
    }
    return this._drillKeys()
  }

  /**
   * Develop the level just drawn out of the shape it replaced: see
   * `renderers/LevelReveal`.
   *
   * The ripple starts at the middle of the level, which is the middle of the
   * feature that was clicked, because the child covers that feature's geography
   * and nothing else. Ordering runs off the label anchors, which are already
   * projected for this level and are the one position per feature the map keeps.
   */
  private _revealLevel(seriesId: string, seed: string): void {
    // The same budget that decides the ghost copy decides this: a per-mark
    // colour ripple is exactly the work a dense map cannot afford.
    const budget = motionBudget(this._markCount())
    const features = this.geo?.features
    if (!this.renderer || !features?.length || budget.properties !== 'all') return
    // The ripple is those transitions and nothing else, so with no duration to
    // run there is nothing to do but the flash of flat colour on the way.
    if (this._markAnimationMs() <= 0) return

    const bounds = this.viewport.measure(this.geo?.collection)
    if (!bounds) return
    const origin: WorldPoint = [
      (bounds[0][0] + bounds[1][0]) / 2,
      (bounds[0][1] + bounds[1][1]) / 2,
    ]

    const ordered = orderFromPoint(features, origin, (f) => this.anchors.get(f.index)?.world)
    const marks: RevealMark[] = []
    for (const { item, order } of ordered) {
      const el = this.renderer.pathFor(seriesId, item.key || item.index)
      if (el) marks.push({ el, order })
    }

    this._reveal = LevelReveal.run({ marks, seed, spread: LEVEL_REVEAL_SPREAD })
  }

  /**
   * Finish a level reveal now, before anything rewrites the fills it holds.
   *
   * The reveal remembers each mark's fill from when it seeded and writes that
   * back as its band releases. New data, new options or a legend toggle landing
   * mid-ripple draws new fills, and without this the next band would put the old
   * colours back over them. That is the documented "fetch the level's rows in
   * the `drilldown` handler" pattern whenever the response is quick. Ending the
   * reveal first restores what was drawn, and the redraw that follows then
   * transitions from there to the new fills like any other update.
   */
  private _endReveal(): void {
    this._reveal?.destroy()
    this._reveal = null
  }

  private _renderBreadcrumb(): void {
    if (!this.breadcrumb) return
    const setting = this._drilldownOptions()?.breadcrumb
    if (setting === false) {
      this.breadcrumb.destroy()
      return
    }

    const rootLabel =
      (typeof setting === 'object' ? setting.rootLabel : undefined) ??
      (this._drillStack[0]?.mapMeta?.levelName as string | undefined) ??
      this._text.breadcrumb.root

    const crumbs: Crumb[] = [{ label: rootLabel, up: this.drillPath.length }]
    this.drillPath.forEach((level, i) => {
      crumbs.push({
        label: level.name ?? level.key,
        up: this.drillPath.length - 1 - i,
      })
    })
    this.breadcrumb.render(crumbs, this._text.breadcrumb.label)
  }

  private _drillAnnouncement(): string {
    const text = this._text.drilldown
    const where = this.drillPath.map((l) => l.name ?? l.key).join(', ')
    const count = this.geo?.features.length ?? 0
    const level = (this.mapMeta?.levelName as string | undefined)?.toLowerCase() ?? text.areas
    return fillTemplate(where ? text.announceIn : text.announce, { count, level, where })
  }

  private _eventPayload(mark: ResolvedMark) {
    return {
      key: mark.key,
      name: mark.name,
      value: mark.value,
      datum: mark.datum,
      properties: mark.properties,
      seriesName: mark.series.config.name,
      seriesIndex: mark.seriesIndex,
      instance: this,
    }
  }

  private _setHover(mark: ResolvedMark): void {
    this.hovered = { seriesId: mark.series.id, markKey: mark.markKey }

    this._moveLegendMarker(mark)

    const el = this.renderer?.markFor(mark.series.id, mark.markKey)
    const states = this.config.states?.hover
    if (el && states?.enabled !== false) {
      if (mark.series.kind === 'paths') {
        // Darkening a thin line barely registers; raising its opacity does.
        el.setAttribute('opacity', '1')
      } else if (el.getAttribute('data-paint')) {
        // A textured feature has no colour to darken: its fill is `url(#id)`, and
        // the def behind it is shared by every feature in the class, so rewriting
        // it would highlight all of them. `brightness` dims the painted result
        // instead, which is the same amount of feedback for one feature.
        const amount = states?.brightness ?? 0.08
        el.style.filter = `brightness(${(1 - amount).toFixed(3)})`
        if (states?.stroke) el.setAttribute('stroke', states.stroke)
        if (states?.strokeWidth != null) el.setAttribute('stroke-width', String(states.strokeWidth))
      } else {
        const base = el.getAttribute('fill')
        if (base) {
          // Resolved afresh: a `var()` fill follows its token live, so the hover
          // tint must not come from what the token was at the last build.
          clearColorCache(this.element)
          const hover = withColorScope(this.element, () => darken(base, states?.brightness ?? 0.08))
          el.setAttribute('fill', hover)
        }
        // An explicit hover outline, for features and bubbles. Restored by
        // `_clearHover` to whatever selection state says it should be.
        if (states?.stroke) el.setAttribute('stroke', states.stroke)
        if (states?.strokeWidth != null) el.setAttribute('stroke-width', String(states.strokeWidth))
      }
      el.classList.add('is-hovered')
    }
    // A region's columns stand over its dots and hide them, so the hover tint
    // goes on the faces as well, or the reader would see no feedback at all;
    // and they rise, above every other column, which also brings a region
    // hidden behind taller ones into view. Focus arrives here too.
    if (states?.enabled !== false && mark.series instanceof PixelSeries) {
      this._tintFaces(mark.series, mark.markKey)
      if (mark.series.columns) this._drawLift(mark.series, mark.markKey)
    }
    // A spike is a group of two halves, each with a fill of its own to tint.
    if (el && states?.enabled !== false && mark.series instanceof SpikeSeries) {
      clearColorCache(this.element)
      const amount = states?.brightness ?? 0.08
      withColorScope(this.element, () => {
        for (const half of Array.from(el.querySelectorAll('[data-fill]'))) {
          const base = half.getAttribute('data-fill')
          if (base) half.setAttribute('fill', darken(base, amount))
        }
      })
    }

    if (this.config.tooltip.enabled !== false && this.tooltip) {
      const height =
        mark.series instanceof PixelSeries && mark.feature
          ? mark.series.heightFor(mark.feature)
          : undefined
      const markup = this.config.tooltip.formatter
        ? this.config.tooltip.formatter({
            key: mark.key,
            name: mark.name,
            value: mark.value,
            datum: mark.datum,
            properties: mark.properties,
            series: mark.series.config as Series,
            ...(height !== undefined ? { height } : {}),
          })
        : Tooltip.defaultContent({
            feature: { key: mark.key, name: mark.name },
            value: mark.value,
            datum: mark.datum,
            series: mark.series,
            format: this.config.tooltip.valueFormatter,
            noData: this._text.noData,
            size: this._tooltipSize(mark),
            // Only when it says something the colour does not: a height that is
            // the series' own value would repeat the line above it.
            height:
              height !== undefined &&
              mark.series instanceof PixelSeries &&
              mark.series.heightIsDistinct
                ? { label: mark.series.heightLabel(), value: height }
                : undefined,
          })

      // An empty string means "nothing to say about this mark", the same as it
      // does for a label formatter. Showing it anyway would park an empty chip
      // next to the pointer, so the only way to opt a mark out of the tooltip
      // would be to disable tooltips for the whole chart.
      if (markup.trim()) {
        const point: ScreenPoint = mark.anchor
          ? this.viewport.worldToScreen(mark.anchor)
          : [this.viewport.width / 2, this.viewport.height / 2]
        this.tooltip.show({ point, html: markup })
      } else {
        this.tooltip.hide()
      }
    }
  }

  private _clearHover(): void {
    if (this.hovered) {
      const { seriesId, markKey } = this.hovered
      const series = this.renderTargets.find((s) => s.id === seriesId)
      const el = this.renderer?.markFor(seriesId, markKey)
      if (el && series) {
        // The selection is matched on the row's key, not the element's (see
        // `_applySelectionStyles`); a feature's are the same.
        let selectionKey = String(markKey)
        el.classList.remove('is-hovered')
        if (series.kind === 'paths') {
          el.setAttribute('opacity', String(series.config.opacity ?? 0.75))
        } else if (series.kind === 'features') {
          const painted = el.getAttribute('data-paint')
          if (painted) {
            el.style.filter = ''
          } else {
            const feature = this.geo?.features.find((f) => (f.key || f.index) === markKey)
            if (feature) el.setAttribute('fill', series.fillFor(feature))
          }
        } else if (series instanceof SpikeSeries) {
          for (const half of Array.from(el.querySelectorAll('[data-fill]'))) {
            const base = half.getAttribute('data-fill')
            if (base) half.setAttribute('fill', base)
          }
          selectionKey = series.items.find((s) => s.markKey === markKey)?.key ?? selectionKey
        } else {
          const bubble = series as BubbleSeries
          const item = bubble.items.find((b) => b.markKey === markKey)
          if (item) {
            el.setAttribute('fill', bubble.fillFor(item))
            selectionKey = item.key
          }
        }
        this._restoreStroke(series, el, selectionKey)
      }
      for (const face of this.renderer?.columnsFor(seriesId, markKey) ?? []) {
        const base = face.getAttribute('data-fill')
        if (base) face.setAttribute('fill', base)
        face.classList.remove('is-hovered')
      }
      this.renderer?.drawColumnLift({ faces: [] })
    }
    this.hovered = null
    this._touchHover = false
    this.tooltip?.hide()
    this.legend?.clearHighlight()
  }

  /**
   * Put the legend's arrow where the hovered feature falls on the scale.
   *
   * The whole point of a choropleth legend is the value-to-colour mapping, and
   * the reader normally has to run it backwards by eye. Hovering runs it for
   * them. A feature with no value parks the arrow rather than pointing at zero,
   * which would be a lie about missing data.
   */
  private _moveLegendMarker(mark: ResolvedMark): void {
    if (!this.legend) return

    const series = mark.series
    let scale: Scale | null = null
    let value: unknown = mark.value

    if (series instanceof ChoroplethSeries) {
      scale = series.scale
    } else if (
      (series instanceof BubbleSeries || series instanceof SpikeSeries) &&
      series.colorScale
    ) {
      scale = series.colorScale
      // Bubbles and spikes size by one field and colour by another, and it is
      // the colour field the bar is showing.
      const items: { markKey: string; colorValue: number | null }[] = series.items
      value = items.find((b) => b.markKey === mark.markKey)?.colorValue ?? null
    } else if ((series instanceof ArcSeries || series instanceof LineSeries) && series.colorScale) {
      scale = series.colorScale
    }

    if (!scale) return
    const position = scale.position(value)
    const label =
      typeof value === 'number' && Number.isFinite(value)
        ? (this.config.legend.tickFormatter ?? this.config.tooltip.valueFormatter ?? formatNumber)(
            value,
          )
        : ''
    this.legend.highlight(series.index, position, label)
  }

  /**
   * Put a mark's outline back after a hover changed it.
   *
   * The right stroke is not the series default: a selected mark keeps its
   * selection outline, which is the same precedence `_applySelectionStyles`
   * applies to every mark at once.
   */
  private _restoreStroke(series: AnySeries, el: SVGElement, selectionKey: string): void {
    const hover = this.config.states?.hover
    if (!hover?.stroke && hover?.strokeWidth == null) return
    if (series.kind === 'paths') return

    const active = this.config.states.active ?? {}
    const selected = this.selection.has(selectionKey) && active.enabled !== false
    const isFeature = series.kind === 'features'
    const stroke = selected
      ? this._selectedStroke()
      : (series.config.stroke?.color ?? (isFeature ? 'none' : '#ffffff'))
    const width = selected
      ? (active.strokeWidth ?? (isFeature ? 1.5 : 2))
      : (series.config.stroke?.width ?? (isFeature ? 0.5 : 1))
    el.setAttribute('stroke', stroke)
    el.setAttribute('stroke-width', String(width))
  }

  private _focusFeature(feature: NormalizedFeature): void {
    const series = this.renderTargets.find((s) => s.kind === 'features')
    if (!series) return
    this._clearHover()
    this._setHover({
      series,
      seriesIndex: series.index,
      key: feature.key,
      name: feature.name,
      value: series.valueFor(feature),
      datum: series.datumFor(feature),
      properties: feature.properties,
      anchor: this._featureAnchor(series, feature),
      feature,
      markKey: feature.key || feature.index,
    })
    this.emit('featureFocus', {
      key: feature.key,
      name: feature.name,
      value: series.valueFor(feature),
      datum: series.datumFor(feature),
      properties: feature.properties,
      seriesName: series.config.name,
      seriesIndex: series.index,
      instance: this,
    })
  }

  /**
   * What the live region says about a feature.
   *
   * The default takes its name from the default tooltip, and its value from
   * `tooltip.valueFormatter` when the page sets one, so the reader hears what a
   * sighted reader sees. Without one it keeps a spoken form rather than the
   * tooltip's raw number: a whole number with its group separators, anything
   * else to two decimals, since sixteen digits of a rate are noise read aloud.
   * `a11y.announcementFormatter` replaces it per feature, and returning null or
   * undefined keeps it.
   */
  private _describeFeature(feature: NormalizedFeature): string {
    const series = this.renderTargets.find((s) => s.kind === 'features')
    const name = Tooltip.defaultTitle(feature)
    if (!series) return name

    const valueFormatter = this.config.tooltip.valueFormatter
    const format =
      typeof valueFormatter === 'function'
        ? (value: number) => Tooltip.defaultValue(value, valueFormatter)
        : (value: number) => (Number.isInteger(value) ? value.toLocaleString() : value.toFixed(2))
    let defaultText = series.describe(feature, { name, format })
    // The size a Dorling circle is drawn at, as the tooltip gives it, unless it
    // is the value just spoken. The basemap has no value to speak, only a name.
    const size = this._dorlingSize(feature.key)
    if (size && (series instanceof BaseFeatures || size.value !== series.valueFor(feature))) {
      defaultText += `, ${size.label} ${size.value == null ? this._text.noData : format(size.value)}`
    }
    const formatter = this.config.a11y.announcementFormatter
    if (typeof formatter !== 'function') return defaultText

    const text = formatter({
      key: feature.key,
      name: feature.name,
      value: series.valueFor(feature),
      datum: series.datumFor(feature),
      properties: feature.properties,
      series: series.config as Series,
      defaultText,
    })
    return text == null ? defaultText : String(text)
  }

  /**
   * What Enter on a focused feature does: exactly what a click on it would.
   *
   * That means drilling when the series has a drilldown, and toggling selection
   * otherwise. Keyboard users had only the selection half, which left the way
   * into a drilldown mouse-only while the way out (Escape) worked, and a11y
   * parity is not a place this product accepts "mostly".
   */
  private _activateFeature(feature: NormalizedFeature): void {
    const series =
      this.renderTargets.find((s): s is FeatureSeries => isFeatureSeries(s) && !!drilldownOf(s)) ??
      this.renderTargets.find((s): s is FeatureSeries => isFeatureSeries(s))
    if (!series) return

    const payload = {
      key: feature.key,
      name: feature.name,
      value: series.valueFor(feature),
      datum: series.datumFor(feature),
      properties: feature.properties,
      seriesName: series.config.name,
      seriesIndex: series.index,
      instance: this,
    }

    const drilldown = drilldownOf(series)
    if (drilldown) {
      this.emit('featureClick', payload as never)
      void this._drill(feature, series, drilldown)
      return
    }

    if (this.config.interaction.selection?.enabled !== false) this.toggleSelection(feature.key)
    this.emit('featureClick', payload as never)
  }

  private _itemSeries(id: string): ItemSeries | undefined {
    return this.series.find((s): s is ItemSeries => s.id === id && isItemSeries(s))
  }

  /** The mark behind an item stop, resolved the way hovering or clicking it is. */
  private _itemStopMark(stop: ItemStop): ResolvedMark | null {
    const series = this._itemSeries(stop.seriesId)
    return series ? this._itemMark(series, stop.index) : null
  }

  /**
   * The generated description of a map whose data is points or routes.
   *
   * The same sentences a choropleth gets about its regions (what kind of map,
   * how many, what it shows, the range, the highest), counted in points or
   * routes rather than in the basemap's areas.
   */
  private _describeItemSeries(series: ItemSeries): string {
    const items: { key: string; name?: string; value: number | null }[] = series.items
    const valued = items
      .filter((item) => item.value != null && Number.isFinite(item.value))
      .map((item) => ({ name: String(item.name ?? item.key), value: item.value as number }))
      .sort((a, b) => b.value - a.value)
    return A11y.describe({
      type: series.type,
      featureCount: items.length,
      unit: series.kind === 'paths' ? ['route', 'routes'] : ['point', 'points'],
      seriesName: series.legendTitle(),
      // Sorted already, so the range is its two ends. No spread into Math.min:
      // a point map can hold more rows than the engine takes as arguments.
      domain: valued.length ? [valued[valued.length - 1].value, valued[0].value] : undefined,
      extremes: valued.slice(0, 3),
      // Only for a series that carries values at all. Markers for a set of
      // offices have no value by design, and "12 points have no data" would
      // report a gap that is not there.
      noDataCount: valued.length ? items.length - valued.length : 0,
    })
  }

  /**
   * What the live region says about a bubble, marker or route: the series' own
   * description of it, or what `a11y.announcementFormatter` writes, exactly as
   * for a region.
   */
  private _describeItem(stop: ItemStop): string {
    const series = this._itemSeries(stop.seriesId)
    const item = series?.itemAt(stop.index)
    if (!series || !item) return ''
    const defaultText = series.describe(item as never)

    const formatter = this.config.a11y.announcementFormatter
    if (typeof formatter !== 'function') return defaultText
    const text = formatter({
      key: item.key,
      name: item.name,
      value: item.value,
      datum: item.datum,
      properties: item.properties,
      series: series.config as Series,
      defaultText,
    })
    return text == null ? defaultText : String(text)
  }

  /** Keyboard focus on an item: the highlight and tooltip that hovering it gives. */
  private _focusItem(stop: ItemStop): void {
    const mark = this._itemStopMark(stop)
    if (!mark) return
    this._clearHover()
    this._setHover(mark)
  }

  /** Enter on an item does what a click on it does. */
  private _activateItem(stop: ItemStop): void {
    const mark = this._itemStopMark(stop)
    if (mark) this._activateMark(mark)
  }

  private _onLegendToggle(classIndex: number, seriesIndex: number, muted?: boolean): void {
    // Draining a class rewrites fills, so a ripple still running has to end
    // first: see `_endReveal`.
    this._endReveal()
    let marks = false
    for (const series of this.renderTargets) {
      if (series.index !== seriesIndex) continue
      // Set to the state the legend now shows, not flipped on its own: a flip
      // can only ever agree with the button if the two started in agreement, and
      // a series that disagreed once would then answer every click backwards.
      const now = series.toggleClass(classIndex)
      if (muted !== undefined && now !== muted) series.toggleClass(classIndex)
      // A feature series answers a toggle by draining the colour out of the
      // class, which is one attribute per feature. A route series answers it by
      // no longer emitting those routes, and that has to go through the draw:
      // `_redrawFills` only ever visits feature series, so before this the swatch
      // dimmed itself and the map did not move.
      if (series.kind !== 'features') marks = true
      // A textured series is in the same position: draining the colour out of a
      // class changes which paint each feature references, and only the draw knows
      // how to build and reference paints.
      else if (series.painted) marks = true
    }
    // A pixel map's columns in the class lie down, and stand again when it is
    // switched back on, at the pace of a data update.
    this._columnTween = true
    try {
      if (marks) this._drawGeometry()
      else this._redrawFills()
    } finally {
      this._columnTween = false
    }
    this._refreshLabelInk()
    this.emit('legendToggle', { classIndex, instance: this })
  }

  /**
   * Lay the labels out again after fills changed outside a draw (a legend
   * toggle, a selection dimming the rest), so each picks its ink against the
   * fill now under it. Once per change, never per frame.
   */
  private _refreshLabelInk(): void {
    if (!this.labels?.candidates.length) return
    withColorScope(this.element, () => this._drawLabels())
  }

  private _redrawFills(): void {
    if (!this.renderer || !this.geo) return
    const features = this.geo.features
    for (const series of this.renderTargets) {
      if (series.kind !== 'features') continue

      for (const feature of features) {
        const path = this.renderer.pathFor(series.id, feature.key || feature.index)
        if (path) path.setAttribute('fill', series.fillFor(feature))
      }
      // Columns carry the fill on their faces, and a muted class lies flat.
      if (series instanceof PixelSeries) this._drawColumns(series)
    }
  }

  private _onCameraChange(): void {
    // Applies the world transform and repositions screen-space symbols.
    this.renderer?.applyCamera()
    // Cheap enough for a per-frame call: `sync` compares against what it last
    // wrote and returns without touching the DOM, which is every frame of a pan.
    this.zoomControls?.sync(this._zoomControlsState())
    // Null except during a level change, where it is the outgoing level being
    // carried along by the same move that settles the incoming one.
    this._ghost?.track(this.viewport.camera)
    // The tiles ride the world transform already; this only fetches the ones a
    // pan has just uncovered, or schedules a new level after a zoom.
    this.tiles?.update()
    this._emitViewChange()
    // A tooltip a tap left up is pinned to where its mark was, so a view that
    // moves after the tap (a zoom button, a cluster or drill zoom) takes it down.
    // Not while the finger is still down: a tap that wobbles pans the map by a
    // pixel or two and is still a tap.
    if (this._touchHover && !this._touch) this._clearHover()

    // Clustered markers depend on the camera scale, but only in steps: the level
    // is quantized, so panning never reclusters and a smooth zoom crosses a
    // boundary a handful of times rather than once a frame.
    const zoom = this.viewport.camera.k
    for (const series of this.renderTargets) {
      if (series instanceof MarkerSeries && series.needsRedraw(zoom)) {
        this.renderer?.drawMarks({ marks: series.marks(zoom), seriesId: series.id })
      }
      // A hexbin's lattice is quantized the same way, and for the same reason.
      // The legend goes with it: the cells are smaller, so they hold fewer
      // points, so the class breaks move. A legend left on the old breaks would
      // be a caption for a map that is no longer underneath it.
      if (series instanceof HexbinSeries && series.needsRedraw(zoom)) {
        this.renderer?.drawBins({
          bins: series.binSpecs(zoom),
          stroke: series.config.stroke,
          opacity: series.config.opacity ?? 1,
          seriesId: series.id,
        })
        this._drawLegend()
      }
      // A screen-grid pixel map resamples at the same levels, and also when a pan
      // carries the viewport out of the area it sampled. Its classes do not move,
      // because the values are the regions' and not the dots', so the legend
      // stays as it is.
      if (series instanceof PixelSeries && series.needsRedraw()) {
        series.reproject()
        this._drawFeatureSeries(series)
        this._applySelectionStyles()
      }
      // Radial spikes keep their length on screen while the globe grows, so
      // a zoom changes which far spikes still rise past the limb.
      if (series instanceof SpikeSeries && series.needsRedraw(zoom)) this._drawSpikes(series)
    }
    // Columns ride the zoom, so the height key, which says how tall a value
    // stands on screen, is drawn again at each zoom level the reader crosses.
    if (
      this._heightKeyLevel !== null &&
      clusterLevel(zoom) !== this._heightKeyLevel &&
      this.renderTargets.some((s) => s instanceof PixelSeries && s.columns)
    ) {
      withColorScope(this.element, () => this._drawLegend())
    }
    // Labels and annotation chips live in screen space, so they must be
    // re-laid-out, but only once per frame no matter how many camera writes
    // happened. Anchors are already projected, so this repositions rather than
    // reprojects; annotations go first so labels keep yielding to them at every
    // zoom level rather than only the one the map opened at.
    if (this._renderRaf === null) {
      this._renderRaf = requestAnimationFrame(() => {
        this._renderRaf = null
        this.annotations?.layout()
        this.labels?.layout(this.annotations?.reserved ?? [])
      })
    }
  }

  private _observeResize(): void {
    // A size in viewport units follows the window, and the window can change
    // with the container staying exactly as it was (a taller window around a
    // `'100vh'` map of fixed width), which the observer below never hears.
    const { width, height } = this.config.chart
    if ([width, height].some((v) => typeof v === 'string' && VIEWPORT_UNIT.test(v))) {
      this._onWindowResize = () => {
        const next = this._plotSize()
        if (next.width === this.viewport.width && next.height === this.viewport.height) return
        // Deferred and coalesced exactly as the observer's relayout is, and
        // sharing its frame, so a resize both of them hear relayouts once.
        if (this._resizeRaf !== null) return
        this._resizeRaf = requestAnimationFrame(() => {
          this._resizeRaf = null
          if (this.rendered) this._relayout()
        })
      }
      window.addEventListener('resize', this._onWindowResize)
    }

    if (typeof ResizeObserver === 'undefined') return
    const isFluid =
      typeof this.config.chart.width === 'string' || typeof this.config.chart.height === 'string'
    if (!isFluid) return

    this._resizeObserver = new ResizeObserver(() => {
      // Measured the way `_measure` will, legend column and all, or a side legend
      // makes every notification look like a 180px change. A pixel more room is
      // ignored, but any less is not: the plot no longer fits beside the legend.
      const growth = this._plotSize().width - this.viewport.width
      if (growth >= 0 && growth < 2) return

      // Relayout writes layout (the plot's own width and height), and writing layout
      // inside a ResizeObserver callback re-entering the same observer is what
      // produces "ResizeObserver loop completed with undelivered notifications" in
      // Chromium: a real console error, in a container whose size depends on its
      // contents. Deferring to the next frame moves the write out of the delivery
      // cycle, and coalesces a drag-resize's burst of entries into one relayout.
      if (this._resizeRaf !== null) return
      this._resizeRaf = requestAnimationFrame(() => {
        this._resizeRaf = null
        if (!this.rendered) return
        this._relayout()
      })
    })
    this._resizeObserver.observe(this.element)
  }

  private _relayout(): void {
    if (!this.rendered) return
    // Asked before the plot changes: a scene framing a feature, left where it
    // landed, is framed again for the new size rather than kept at a scale
    // chosen for the old one.
    const refit = this.story?.holdsFit() ?? false
    // A `responsive` rule can swap the scenes for a shorter list at this width.
    const stories = this._storyCache?.resolution
    // A morph in flight writes each frame into the paths it started on, and
    // lands them on the strings it was heading for, which were drawn at the old
    // size. Left running through a resize it redrew every region it moved at
    // the old scale over the new one, where it stayed. Landed first, the
    // redraw below rescales what it landed.
    this._morph?.destroy()
    this._morph = null
    const previousCenter = this.viewport.center()
    const previousZoom = this.viewport.camera.k
    // A resize must not un-spin the globe, for the same reason it must not
    // discard where the reader had navigated to.
    const previousRotation = this.viewport.rotatable ? this.viewport.rotation : undefined

    const pass = () => {
      this._measure()
      // A Dorling layout is solved on a plane of its own, not in pixels, so a
      // resize only rescales it: the refit below is all it needs. A responsive
      // rule can still give it new options at the new width, and those are
      // new circles, with series joined to them afresh.
      const resolved = !!this._syncDorling()
      this.renderer?.resize(this.viewport.width, this.viewport.height)
      this.labels?.destroy()
      this.annotations?.destroy()
      this._buildViewport(previousRotation)
      if (resolved) {
        this.warnings = []
        this._buildSeries()
      } else {
        this._reprojectSeries()
      }

      // Preserve the reader's position across a resize: refitting to the data would
      // silently discard wherever they had navigated to.
      if (previousCenter && previousZoom !== 1) {
        const next = this.viewport.cameraForCenter(previousCenter, previousZoom)
        if (next) this.viewport.camera = next
      }

      this._draw()
    }
    pass()
    // The measure above read the legend as it was last drawn, and a legend that
    // has just moved off a side was drawn as a tall column, not the row it is
    // now, so a percentage-height plot came out short by the difference. Now it
    // is drawn as what it is, once more settles it: the row's height depends on
    // the container's width, never on the plot's, so a second pass cannot move
    // it again. The first pass's notes would only be repeated.
    if (this._plotSize().height !== this.viewport.height) {
      const warnings = this.warnings.length
      pass()
      this.warnings.length = warnings
    }
    this.renderer?.applyCamera()
    if (this._storyResolution() !== stories) this._syncStory(stories, false)
    else if (refit) this.story?.refit()
    this.emit('resized', {
      width: this.viewport.width,
      height: this.viewport.height,
    })
    this._emitViewChange()
  }

  /**
   * Recompute every feature's label anchor.
   *
   * Anchors live in a side map keyed by feature index rather than on the feature
   * objects, which hold the caller's properties and geometry. They are
   * world-space, so they survive camera changes and only need recomputing when
   * the projection changes, which includes the globe turning.
   */
  private _rebuildAnchors(): void {
    this.anchors = new Map()
    if (!this.geo) return
    for (const feature of this.geo.features) {
      const anchor = labelAnchor(this.viewport, feature)
      if (anchor) this.anchors.set(feature.index, anchor)
    }
  }

  /**
   * Redraw after the sphere has turned.
   *
   * A rotation is a projection change, so unlike a pan or a zoom it invalidates
   * every projected coordinate: paths, arc geometry, bubble positions and label
   * anchors all have to be rebuilt. That is the price
   * of the gesture and there is no cheaper correct version, so the work is
   * coalesced to one pass per frame instead: a 120 Hz mouse delivers pointer
   * moves faster than the display can show them, and reprojecting twice for one
   * painted frame is pure waste.
   *
   * @param immediate Redraw now rather than on the next frame. For a camera
   *   move, which is already once per frame and has to stay in step with the
   *   affine transform applied straight after it.
   */
  private _onRotate(immediate = false): void {
    if (this._destroyed || !this.rendered) return
    this.emit('rotate', { rotate: this.viewport.rotation })
    this._emitViewChange()
    // A spin is navigation, so it is what the reset button offers to undo.
    this.zoomControls?.sync(this._zoomControlsState())

    if (immediate || typeof requestAnimationFrame === 'undefined') {
      // A deferred pass would only repeat this one against the same rotation.
      if (this._rotateRaf !== null) {
        cancelAnimationFrame(this._rotateRaf)
        this._rotateRaf = null
      }
      this._redrawRotated()
      return
    }

    if (this._rotateRaf !== null) return
    this._rotateRaf = requestAnimationFrame(() => {
      this._rotateRaf = null
      if (this._destroyed) return
      this._redrawRotated()
    })
  }

  private _redrawRotated(): void {
    this._reprojectSeries()
    this._rebuildAnchors()
    this._drawBaseLayers()
    // A turned Mercator no longer matches the tiles, so this is what clears them.
    this.tiles?.update()
    this._drawGeometry()
    // Marks and symbols may have been created or pruned as geography crossed the
    // limb, and the delegated listeners live on the layer, so this is a no-op
    // whenever the layers already exist.
    this._bindMarkEvents()
    // In the map's colour scope, as in `_draw`: a fill first seen after a turn
    // (it was behind the limb at render) has its label ink worked out here, and
    // a `var()` palette on the container only resolves inside it.
    withColorScope(this.element, () => this._drawOverlay())
  }

  /** Rebuild projection-dependent geometry after a projection or size change. */
  private _reprojectSeries(): void {
    for (const series of this.series) {
      if (
        series instanceof BubbleSeries ||
        series instanceof ArcSeries ||
        series instanceof LineSeries ||
        // Markers cache world positions like bubbles do, and also drop their
        // cluster cache here, so the next draw reclusters against the new ones.
        series instanceof MarkerSeries ||
        // A hexbin bins in world space, so a new projection is new world
        // coordinates and the whole lattice has to be rebuilt, not just moved.
        series instanceof HexbinSeries ||
        // A pixel map's dots are projected points, for the same reason.
        series instanceof PixelSeries ||
        series instanceof SpikeSeries
      ) {
        series.reproject(this.viewport)
      }
    }
  }

  // --- public API -----------------------------------------------------------

  /** Replace series data, tweening fills rather than rebuilding the DOM. */
  updateSeries(series: readonly Series[]): this {
    this.userOptions = merge(this.userOptions, { series })
    // Written to the options all the same, where the scenes that draw the
    // configured series pick it up. Saying so saves a puzzled search for why
    // the map did not change.
    this._redrawSeries(
      this._sceneOverlay?.series
        ? 'the current story scene sets series, so this update applies to the scenes that do not.'
        : undefined,
    )
    return this
  }

  /**
   * Redraw the series from the options as they resolve now, tweening fills
   * rather than rebuilding the DOM. Shared by `updateSeries` and a scene's
   * series, which differ only in where the new series are written.
   *
   * @param cold Solve Dorling circles cold, for a scene (see `_applyDorling`).
   */
  private _redrawSeries(note?: string, cold = false): void {
    this.config = this._resolveConfig()
    this.warnings = note ? [note] : []
    // The option warnings still hold, and a scene that draws its own series
    // comes through here, so without them the story's warnings would vanish
    // as soon as the reader reached one.
    this._warnUnimplemented()
    this._endReveal()
    // Under a Dorling layout new numbers are new circles. They are solved warm
    // from where the circles are, so each stays where the reader last saw it,
    // and they are swapped in before the series are built, because the series
    // join to the geometry that will be drawn. Here and not only in
    // `updateOptions`, because the framework wrappers send a change of data
    // alone through this call. A scene's series are solved cold instead.
    const resized = this._syncDorling(cold)
    // New values never move the map, but switching height on or off, or asking
    // for taller columns, changes the tilt or the room the fit leaves for them.
    const refit = !!this.geo && !!this.renderer && this._tiltViewKey() !== this._builtTiltView
    if (refit) {
      this.labels?.destroy()
      this.annotations?.destroy()
      this._buildViewport()
    }
    this._buildSeries()
    // New values on the same ground tween the columns to their new heights. A
    // refit has moved the ground under them, and they are simply redrawn on it.
    this._columnTween = !refit
    try {
      this._draw()
    } finally {
      this._columnTween = false
    }
    // Before the morph starts, because a relayout lands any morph in flight:
    // new data that gives the legend another line would otherwise stop the
    // circles the moment they set off.
    this._reconcileHeight()
    if (resized?.from) this._startMorph(resized.from)
    this._reportDiagnostics()
    // The series are part of the config every gate reads: a pixel series, or
    // height that tilts the map, arriving here is as much in use as it would be
    // through `updateOptions`, and one leaving takes its gate with it.
    this._checkPremium()
    this._evaluateLicense()
    this.emit('updated', { instance: this })
  }

  /**
   * Merge new options and redraw.
   *
   * @param flags.redrawGeometry Force reprojection. Inferred for map and
   *   projection changes, so it is only needed for exotic cases.
   */
  async updateOptions(
    options: ApexMapsOptions,
    { redrawGeometry }: { redrawGeometry?: boolean } = {},
  ): Promise<this> {
    if (this._destroyed) return this
    // A module registered since the last pass is used from this update on. No
    // geometry redraw is forced for it: the series are rebuilt and redrawn by
    // every options change, and a forced one would reseed a Dorling layout.
    this._syncModules()
    const previous = this.config
    // Read before anything changes: whether the reader was still on the scene
    // as it landed, and which resolution of the story was in force.
    const onScene = this.story?.settled ?? false
    const stories = this._storyCache?.resolution
    this.userOptions = mergeOptions(this.userOptions, options ?? {})
    this.config = this._resolveConfig()
    const rendering = this._deferToRender(previous)
    if (rendering) return rendering
    const mapChanged = this._mapChanged(previous)
    const landed = await this._applyConfigChange(previous, { redrawGeometry })
    if (landed && !this._destroyed) this._syncStory(stories, onScene || mapChanged)
    return this
  }

  /**
   * Bring the story in line with options that have just landed.
   *
   * The scene state lives in the overlay and the annotation filter, so it
   * survives the update by itself. The scene is put back, as a cut, only when
   * something could have moved the map off it: the story itself changed, the
   * map changed (which resets the drill and the camera), a change was on its
   * way, or the reader was still on the scene as it landed. A reader who had
   * panned away keeps their view: the story never snaps back on its own.
   */
  private _syncStory(before: StoryResolution | undefined, reassert: boolean): void {
    const resolution = this._storyResolution()
    if (!resolution.states.length) {
      if (this.story) void this._removeStory()
      return
    }
    const story = this.story
    if (!story) {
      // A story added through the options opens as one added at render does.
      this._configureStory()
      const open = this._attachStoryDrivers()
      this.story?.start(open ?? undefined)
      return
    }
    if (resolution !== before) story.configure(resolution)
    if (resolution !== before || reassert || story.changing) story.reassert()
    // New drivers, or the same ones retitled for a new locale. A scroll driver
    // that has just arrived reads the scene the page is on, which wins.
    const open = this._attachStoryDrivers()
    if (open && this._storyDrivers?.scroll && open.index !== story.index) {
      void story.request(open.index, 'scroll')
    }
  }

  /**
   * Build the story's drivers from its resolved options: the scroll driver,
   * the playback rules, the deep link and the controls. Rebuilt only when
   * those options change; otherwise the controls are retitled and resynced.
   *
   * Attached only in the render tail, after the gestures, so a map destroyed
   * while its geometry loads never creates an observer.
   *
   * @returns The opening scene the page chose (a deep link, or where a scroll
   *   story's page already is), or null to open where the story says.
   */
  private _attachStoryDrivers(): { index: number; trigger: SceneTrigger; force: boolean } | null {
    const story = this.story
    if (!story || !this.plot || this._destroyed) {
      this._detachStoryDrivers()
      return null
    }
    const resolution = this._storyResolution()
    const { drivers } = resolution
    const key = JSON.stringify(drivers)
    const current = this._storyDrivers
    if (current?.key === key) {
      // The scenes may have changed under the same drivers: the steps are
      // bound to scenes again, and the controls redrawn for them.
      if (current.resolution !== resolution) current.scroll?.refresh()
      current.resolution = resolution
      this._renderStoryControls()
      return null
    }
    const hadAutoplay = !!current?.autoplay
    this._detachStoryDrivers()
    const set: StoryDriverSet = {
      key,
      resolution,
      scroll: null,
      autoplay: null,
      deepLink: null,
      controls: null,
      warnings: [],
    }
    this._storyDrivers = set
    const warn = (message: string) => {
      if (set.warnings.includes(message) || this._storyDrivers !== set) return
      set.warnings.push(message)
      this.warnings.push(message)
      this._reportDiagnostics()
    }
    let open: { index: number; trigger: SceneTrigger; force: boolean } | null = null

    let linked = -1
    if (drivers.deepLink) {
      const param = drivers.deepLink
      set.deepLink = new DeepLink(param)
      const rival = GLOBAL.instances.some(
        ({ instance }) =>
          instance !== this &&
          !instance._destroyed &&
          instance._storyDrivers?.deepLink?.param === param,
      )
      if (rival) {
        warn(
          `story.deepLink "${param}" is also the parameter of another map on this page, so the two write over each other's scene. Give each its own name.`,
        )
      }
      // Once per map, at its first render: after that the URL follows the
      // story, and reading it again would only read back what was written.
      const id = this._deepLinkRead ? null : set.deepLink.read()
      this._deepLinkRead = true
      if (id !== null) {
        linked = story.ids.indexOf(id)
        if (linked < 0) {
          warn(
            `the link asks for story scene "${id}", which this story does not have, so it opens where it would have anyway.`,
          )
        }
      }
    }

    if (drivers.scroll) {
      const scroll = new ScrollDriver(
        {
          element: this.element,
          ids: () => story.ids,
          initial: () => story.initial,
          request: (index) => void story.request(index, 'scroll'),
          warn,
          reducedMotion: () => prefersReducedMotion(),
        },
        drivers.scroll,
      )
      set.scroll = scroll
      const shown = scroll.attach()
      // In a scroll story the page's position is the truth. A deep link moves
      // it only from the very top: a page that opens scrolled is a reload that
      // put the reader back where they were, and that is where they are.
      if (linked >= 0 && scroll.atStart() && scroll.jump(linked)) {
        open = { index: linked, trigger: 'deepLink', force: true }
      } else open = { index: shown, trigger: 'start', force: true }
      story.drive(scroll)
      scroll.setCurrent(open.index)
    } else if (linked >= 0) {
      open = { index: linked, trigger: 'deepLink', force: false }
    }

    if (drivers.controls.show) {
      set.controls = new StoryControls({
        container: this.plot,
        options: drivers.controls,
        labels: this._text.story,
        onGo: (index) => void story.request(index, 'controls'),
        onPlay: (play) => story.setPlaying(play, 'controls'),
      })
    }

    if (drivers.autoplay) {
      set.autoplay = new Autoplay({
        element: this.element,
        hold: (name, on, reason) => story.hold(name, on, reason),
        stop: (reason) => story.setPlaying(false, reason),
      })
      set.autoplay.attach()
      // Once the opening scene has landed, so its dwell is reading time. Not on
      // its own under reduced motion: content that moves by itself is motion,
      // and the play button is there for a reader who wants it.
      void story.opening.then(() => {
        if (this.story !== story || this._storyDrivers !== set || this._destroyed) return
        if (!prefersReducedMotion()) story.setPlaying(true, 'start')
      })
    } else if (hadAutoplay) {
      story.setPlaying(false, 'api')
      story.clearHolds()
    }

    this._renderStoryControls()
    return open
  }

  /** Take the story's drivers down: every listener, observer and timer goes. */
  private _detachStoryDrivers(): void {
    const set = this._storyDrivers
    if (!set) return
    this._storyDrivers = null
    set.scroll?.destroy()
    set.autoplay?.destroy()
    set.deepLink?.destroy()
    set.controls?.destroy()
    this.story?.drive(null)
  }

  /** Draw the controls for the target scene, in the locale's words. */
  private _renderStoryControls(): void {
    const controls = this._storyDrivers?.controls
    const story = this.story
    if (!controls || !story) return
    controls.labels = this._text.story
    controls.render(this._storyControlsState(story))
  }

  private _storyControlsState(story: Story): StoryControlsState {
    return {
      index: story.index,
      count: story.count,
      names: Array.from({ length: story.count }, (_, i) => story.sceneName(i)),
      loop: story.loop,
      playing: story.wantsToPlay,
    }
  }

  /**
   * Keep the drivers in step with the story, before the page hears of it: the
   * controls and the current step follow the target, and the URL follows the
   * scene once it has landed.
   */
  private _onStoryEvent<K extends ApexMapsEventName>(event: K, payload: ApexMapsEventMap[K]): void {
    const set = this._storyDrivers
    const story = this.story
    if (!set || !story) return
    if (event === 'sceneChange' || event === 'autoplayChange') {
      set.controls?.sync(this._storyControlsState(story))
      if (event === 'sceneChange') set.scroll?.setCurrent(story.index)
    } else if (event === 'sceneChangeEnd' && set.deepLink) {
      const { index, id } = payload as ApexMapsEventMap['sceneChangeEnd']
      set.deepLink.write(index === story.initial ? null : id)
    }
  }

  /** Build, reconfigure or drop the story controller to match the options. */
  private _configureStory(): void {
    const resolution = this._storyResolution()
    if (!resolution.states.length) {
      if (this.story) void this._removeStory()
      return
    }
    if (this.story) this.story.configure(resolution)
    else this.story = new Story(this._storyHost(), resolution)
    // Installed even when empty: it is how `toSpec` tells that the level on
    // screen is a scene's doing.
    this._sceneOverlay ??= {}
  }

  /**
   * Take a removed story's state off the map: its series, layout, annotation
   * filter and scene text go, and the map draws its options again. The camera,
   * the drill and the selection stay where they are, since they are live state
   * the page may want to keep.
   */
  private async _removeStory(): Promise<void> {
    this._detachStoryDrivers()
    const story = this.story
    this.story = null
    story?.destroy()
    this._sceneText = null
    this._setAnnotationFilter(null, { animate: false })
    if (this._sceneOverlay?.series) this._setSceneSeries(null)
    else if (this.rendered) this._setupA11y()
    await this._setLayout(null, { motion: 'cut' })
    // A story added again while the layout went owns the overlay now.
    if (this.story || this._destroyed) return
    this._sceneOverlay = null
    this.config = this._resolveConfig()
  }

  /**
   * The `story` option resolved into one complete state per scene, memoised on
   * everything that goes into it. A JSON comparison, as for `interaction`:
   * the framework bindings hand over a fresh options tree on every render, so
   * identity would resolve the story afresh each time.
   */
  private _storyResolution(): StoryResolution {
    const base = this._baseConfig
    const story = base.story
    if (!hasScenes(story) && (story == null || Object.keys(story).length <= 1)) {
      if (this._storyCache?.key !== '') {
        this._storyCache = { key: '', resolution: resolveStory(null, NO_STORY_BASE) }
      }
      return this._storyCache.resolution
    }
    // The map the page named, not the level a drill has rewritten `geo.map` to.
    const top = this._drillStack.length ? this._drillStack[0].mapSource : this.userOptions.geo?.map
    const annotationIds = new Set<string>()
    const generatedIds = new Set<string>()
    const collect = (list: readonly { id?: string }[] | undefined, prefix: string) =>
      (list ?? []).forEach((a, i) =>
        a?.id ? annotationIds.add(a.id) : generatedIds.add(`${prefix}-${i}`),
      )
    collect(base.annotations?.points, 'point')
    collect(base.annotations?.features, 'feature')
    collect(base.annotations?.areas, 'area')
    const drilldown = (base.series ?? []).some((s) => 'drilldown' in s && !!s.drilldown)
    const layout = base.geo?.layout ?? null
    const topId = typeof top === 'string' ? top : null

    let key: string
    try {
      key = JSON.stringify([story, layout, [...annotationIds], [...generatedIds], drilldown, topId])
    } catch {
      // Unserialisable (a cycle): resolved afresh every time rather than never.
      key = `#${Math.random()}`
    }
    if (this._storyCache?.key === key) return this._storyCache.resolution
    const resolution = resolveStory(story, {
      layout,
      annotationIds,
      generatedIds,
      drilldown,
      layoutAvailable: (name) => topId !== null && this._layoutExists(topId, name),
    })
    this._storyCache = { key, resolution }
    return resolution
  }

  /**
   * Whether `map` can be drawn in `layout`, asked the way drawing it would ask.
   *
   * A grid layout swaps a named map for a layout pack of another id, so it
   * exists when `_sourceFor` finds one. A Dorling layout is computed from the
   * boundaries themselves after they load (see `_applyDorling`), so
   * `_sourceFor` hands back the map unchanged, and asking it would drop every
   * scene naming one. It is answered the way its draw path answers it instead:
   * any map that loads as real boundaries can be drawn as circles, and only a
   * map that already names a layout (`'us/states@hex'`) cannot, since
   * `_applyDorling` leaves that drawn as it is. Any new kind of layout has to
   * be answered here the way its own draw path answers it, and the premium
   * gate's grid check (which counts any scene layout as a grid) has to learn
   * which kinds are not grids.
   */
  private _layoutExists(map: string, layout: LayoutOption): boolean {
    const kind = layoutKind(layout)
    if (!kind) return false
    if (kind === 'dorling') return !mapMeta(map)?.layout
    try {
      return this._sourceFor(map, layout) !== map
    } catch {
      return false
    }
  }

  /**
   * The camera target for a scene's view, on the level on screen.
   *
   * A view leaves the rotation to the level's own whenever it gives none,
   * never to wherever the last scene turned the sphere, which would land the
   * same scene differently by route. On a globe a place or a fit decides which
   * way the sphere faces, so only the roll is supplied there.
   */
  private _sceneCamera(state: SceneState): CameraTarget | null {
    if (!this.camera || !this.geo) return null
    const vp = this.viewport
    const opening: CameraTarget = { k: 1, x: 0, y: 0 }
    if (vp.rotatable) opening.rotate = [...this._initialRotation]
    const view = state.view as (ViewTarget & { rotate?: unknown }) | null
    if (!view) return opening

    let asked = view
    if (vp.rotatable && view.rotate === undefined) {
      const { center, fit } = view as { center?: unknown; fit?: unknown }
      const facing =
        vp.supportsRecentre() && (center !== undefined || (fit !== undefined && fit !== 'world'))
      const turn: [number, number, number] = facing
        ? [0, 0, this._initialRotation[2]]
        : [...this._initialRotation]
      asked = { ...view, rotate: turn } as ViewTarget
    }
    // A fit whose keys are all missing from this level, say, lands on the
    // level's opening view; the note in the diagnostics says which keys.
    return this._cameraForView(asked, `story scene "${state.id}"`) ?? opening
  }

  /**
   * The map as `map.story` sees it. An object of closures rather than the
   * map itself, so the engine reaches nothing it is not handed.
   */
  private _storyHost(): StoryHost {
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
    const sameTurn = (a: readonly number[], b: readonly number[]) =>
      a.every((angle, i) => near(((((angle - b[i]) % 360) + 540) % 360) - 180, 0))
    const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
      a.size === b.size && [...a].every((v) => b.has(v))
    const destroyed = () => this._destroyed
    return {
      get destroyed() {
        return destroyed()
      },
      // The map itself, as the event payloads carry it.
      instance: this,
      live: () => ({
        layout: this.config.geo?.layout ?? null,
        layoutMarker: this._sceneOverlay?.layout ?? null,
        drillPath: this._drillKeys(),
        selection: [...this.selection].sort(),
        seriesDrawn: this._seriesDrawn,
        seriesOverlay: this._sceneOverlay?.series ?? null,
      }),
      quiesce: (state) => {
        // A pan or spin still coasting writes the camera from a loop of its
        // own, and a morph holds shapes mid-flight; both land or stop here.
        this.zoomPan?.stop()
        this.globe?.stop()
        this._morph?.destroy()
        this._morph = null
        // A level change heading for this scene's level is left to finish,
        // and the drill trail joins it. One heading anywhere else is stopped
        // where it got to.
        const inFlight = this._levelInFlight
        const sameLevel =
          !!inFlight &&
          sameKeys(inFlight.keys, state.drillPath) &&
          sameLayout(this.config.geo?.layout ?? null, state.effectiveLayout)
        if (this._drilling && !sameLevel) this._abortLevelChange()
        // A layout on its way to this scene's is waited for; one on its way to
        // another is superseded by the scene's own, through the load token.
        const layout = this._layoutRun
        if (layout) return sameLayout(layout.layout, state.effectiveLayout) ? layout.done : null
        if (!this._drilling) this.camera?.stop()
        return null
      },
      setLayout: (layout, motion) => this._setLayout(layout, { motion }),
      drillToPath: (keys, motion, alive) =>
        this._drillToPath(keys, { motion, settle: false, announce: false }, alive),
      setSeries: (series, redraw) => this._setSceneSeries(series, redraw),
      setSelection: (keys) => {
        this.setSelection(keys)
      },
      setAnnotations: (filter, animate) => {
        const current = this._annotationFilter
        const same =
          (!current && !filter) ||
          (!!current &&
            !!filter &&
            sameSet(current.owned, filter.owned) &&
            sameSet(current.visible, filter.visible))
        if (!same) this._setAnnotationFilter(filter, { animate })
      },
      setSceneText: (text, description) => {
        const current = this._sceneText
        if (current?.text === text && current?.description === description) return
        if (text === null && !current) return
        this._sceneText = text === null ? null : { text, description }
        if (this.rendered) this._setupA11y()
      },
      planCamera: (state) => {
        const camera = this.camera
        const target = this._sceneCamera(state)
        if (!camera || !target) return null
        const move = camera.resolveMove(target)
        const vp = this.viewport
        const turns = !!move.rotation && !sameTurn(move.rotation, vp.rotation)
        const still =
          !move.camera ||
          (near(move.camera.k, vp.camera.k) &&
            near(move.camera.x, vp.camera.x) &&
            near(move.camera.y, vp.camera.y))
        const plan: CameraPlan = { turns, matches: !turns && still, size: [vp.width, vp.height] }
        return plan
      },
      moveCamera: (state, transition, duration, ease) => {
        const target = this._sceneCamera(state)
        if (!target) return Promise.resolve(false)
        return this._moveCamera(target, { transition, duration, ease })
      },
      motionOff: () =>
        prefersReducedMotion() ||
        this.config.chart.animations?.enabled === false ||
        !motionBudget(this._markCount()).animate ||
        // Frames do not run in a hidden tab, so a move awaiting them would
        // stall every scene after it until the reader came back.
        (typeof document !== 'undefined' && document.visibilityState === 'hidden'),
      busy: () => this._drilling || !!this._layoutRun,
      cheapTurns: () => motionBudget(this._markCount()).properties !== 'all',
      plotSize: () => [this.viewport.width, this.viewport.height],
      snapshot: () => ({
        camera: { ...this.viewport.camera },
        rotation: [...this.viewport.rotation],
        drill: this._drillKeys(),
        selection: [...this.selection].sort(),
      }),
      sameAsSnapshot: (snapshot) => {
        const s = snapshot as {
          camera: CameraState
          rotation: number[]
          drill: string[]
          selection: string[]
        } | null
        if (!s) return false
        const cam = this.viewport.camera
        return (
          near(s.camera.k, cam.k) &&
          near(s.camera.x, cam.x) &&
          near(s.camera.y, cam.y) &&
          sameTurn(s.rotation, this.viewport.rotation) &&
          sameKeys(s.drill, this._drillKeys()) &&
          sameKeys(s.selection, [...this.selection].sort())
        )
      },
      levelAnnouncement: () => this._drillAnnouncement(),
      announce: (message) => this.a11y?.announce(message),
      text: () => this._text.story,
      emit: (event, payload) => {
        this._onStoryEvent(event, payload)
        this.emit(event, payload)
      },
    }
  }

  /**
   * Whether the config changed from `previous` to a new map: one that has to be
   * loaded and ingested afresh, which abandons the drill trail.
   */
  private _mapChanged(previous: ResolvedOptions): boolean {
    return this._geometryChange(previous).mapChanged
  }

  /**
   * How the geometry changes from `previous` to the config now, read before
   * anything is redrawn.
   *
   * Layout counts as a map change: `updateOptions({ geo: { layout: 'hex' } })`
   * leaves `geo.map` alone but has to fetch and ingest different geometry, so
   * comparing only `map` would change the config and redraw the old shapes.
   * This is the path a geography-to-honeycomb toggle takes, and a scene's
   * layout takes it too. Compared by the kind of layout, not by identity: the
   * options merge copies an object layout on every update, so
   * `{ type: 'dorling' }` is never `===` to the one before it, and every update
   * would have reloaded the map. A change to a Dorling layout's own options is
   * not a new map either: the boundaries it is computed from are already here,
   * and `_syncDorling` solves again from them if the change moves anything.
   *
   * Switching between the boundaries and their circles below the top of a
   * drill trail is not a new map. Taken as one, it abandoned the trail and
   * loaded what drilling had written into `geo.map`, which is the child pack
   * whole: every county in the country, where the reader was looking at one
   * state's. The circles are computed from the boundaries on screen, and the
   * boundaries are held with the circles, so the switch is made in place,
   * with no fetch, and the trail stays (`_restoreLevel` switches each level
   * above as the reader climbs back to it). A grid layout is loaded as a
   * geometry of its own, so a switch to or from one still takes the
   * map-change path.
   */
  private _geometryChange(previous: ResolvedOptions): {
    previousKind: string | null
    nextKind: string | null
    switchInPlace: boolean
    mapChanged: boolean
  } {
    const previousKind = layoutKind(previous.geo?.layout)
    const nextKind = layoutKind(this.config.geo?.layout)
    const switchInPlace =
      this.drillPath.length > 0 &&
      previous.geo?.map === this.config.geo?.map &&
      previousKind !== nextKind &&
      previousKind !== 'hex' &&
      nextKind !== 'hex' &&
      (this._drawsDorling() || !this.mapMeta?.layout)
    const mapChanged =
      (previous.geo?.map !== this.config.geo?.map || previousKind !== nextKind) && !switchInPlace
    return { previousKind, nextKind, switchInPlace, mapChanged }
  }

  /**
   * render() is still loading its geometry, so nothing is drawn yet and the
   * instance is half built. Drawing into it now would be overwritten by the
   * render tail, which builds everything from the live config anyway, so the
   * config already resolved is all a change has to leave behind. A map change
   * also tells the render to load again, and the caller waits on that render:
   * the geometry it loads is this call's map, so its failure is this call's.
   * Any other change still resolves once the map is drawn, but it asked for no
   * geometry and must not inherit a geometry error. Handing it the render's
   * rejection reported one failure twice, and a `void map.updateOptions(...)`
   * sent before the first render settled became an unhandled rejection.
   *
   * @returns The promise to hand the caller, or null when the map is drawn and
   *   the change should be applied now.
   */
  private _deferToRender(previous: ResolvedOptions): Promise<this> | null {
    if (!this._geometryPending || !this._rendering) return null
    const mapChanged = this._mapChanged(previous)
    if (mapChanged) this._geoLoad++
    this._applyTheme()
    this._applyStateVars()
    this._measure()
    if (mapChanged) return this._rendering
    return this._rendering.then(
      () => this,
      () => this,
    )
  }

  /**
   * Bring the drawn map in line with a config that has just been resolved from
   * `previous`: the body of `updateOptions` after its merge, shared with a
   * scene's layout, which changes the config through the overlay instead.
   *
   * @param flags.instant Swap a changed representation with no morph and land
   *   the camera at once, for a level change made as a cut.
   * @param flags.cold Solve Dorling circles from their seeds, not warm from
   *   the circles on screen, for a change a story scene makes (see
   *   `_applyDorling`).
   * @returns Whether the change landed: false when the map was destroyed or a
   *   newer map change superseded it while its geometry loaded.
   */
  private async _applyConfigChange(
    previous: ResolvedOptions,
    {
      redrawGeometry,
      instant,
      cold = false,
    }: { redrawGeometry?: boolean; instant?: boolean; cold?: boolean } = {},
  ): Promise<boolean> {
    // See `_geometryChange` for why layouts are compared by kind, and when a
    // switch between the boundaries and their circles is made in place.
    const { previousKind, nextKind, switchInPlace, mapChanged } = this._geometryChange(previous)
    const drawsDorling = this._drawsDorling()
    const drilled = this.drillPath.length > 0
    const projectionChanged =
      JSON.stringify(previous.geo?.projection) !== JSON.stringify(this.config.geo?.projection)
    // Under a Dorling layout the projection and the framing are where the
    // circles are seeded from, so changing any of them seeds them again. Under
    // the boundaries and a grid, only the projection is read here, as before.
    const framingChanged =
      projectionChanged ||
      JSON.stringify(previous.geo?.view?.fit ?? null) !==
        JSON.stringify(this.config.geo?.view?.fit ?? null) ||
      JSON.stringify(previous.geo?.view?.padding ?? null) !==
        JSON.stringify(this.config.geo?.view?.padding ?? null)
    const sizeChanged =
      previous.chart?.width !== this.config.chart?.width ||
      previous.chart?.height !== this.config.chart?.height ||
      // A legend moving to or from a side changes how much width is left for
      // the plot, which is a resize by any other name.
      this._reservedLegendWidth() !== reservedLegendWidth(previous.legend)

    // Captured before the swap, because after it the marks hold the new shapes
    // and the old ones are gone. Both halves of the comparison are needed: the
    // shapes on screen now, and which region set they were a picture of. And
    // captured before a morph still in flight is stopped, because stopping it
    // lands every region on its target: a second toggle made mid-flight then
    // snapped each region to where the first was heading and flew it back from
    // there, instead of turning round from where the reader could see it.
    //
    // Under a Dorling layout every update is captured, because any of them can
    // move the circles (new sizes, a new gap, new framing). The morph runs when
    // they did move, or when a flight was already under way: a colour change
    // made while circles are still flying lets the flight go on from where it
    // was rather than landing it. Never for a resize alone, which rescales
    // every circle and is not a change anyone needs to follow.
    const reseed = drawsDorling && !mapChanged && (framingChanged || !!redrawGeometry)
    const pixelsBefore = this._drawnPixels()
    const inFlight = !!this._morph
    const morphFrom = mapChanged || switchInPlace || drawsDorling ? this._captureShapes() : null
    this._morph?.destroy()
    this._morph = null
    this._endReveal()
    let moved = mapChanged || reseed || switchInPlace
    const morphSet = this._regionSetId()
    const wasGrid = !!this.mapMeta?.layout
    // A tilt, or the room above it for columns, is part of the fit.
    const tiltChanged = this._tiltViewKey() !== this._builtTiltView
    const rebuilt = !!(
      redrawGeometry ||
      mapChanged ||
      projectionChanged ||
      tiltChanged ||
      reseed ||
      switchInPlace
    )

    if (rebuilt) {
      if ((reseed || switchInPlace) && drawsDorling && this._dorling) {
        // Back to the boundaries the circles stand for, to seed them again
        // under the new projection or framing, or to draw them as they are
        // when the circles are being switched off. Already loaded, so no
        // fetch, and the drill trail stays: nothing the reader navigated has
        // changed.
        const { base } = this._dorling.seeding
        this.mapMeta = base.meta
        this.geo = base.geo
      } else if (mapChanged) {
        // A caller changing the map is a new starting point, so any drilldown
        // trail is abandoned rather than left pointing at levels that no longer
        // relate to what is on screen. Drilling changes the map through its own
        // path, so it never reaches here.
        //
        // A level change still on its way is abandoned with it. Left to notice on
        // its own, a drill waiting on a child pack held the lock until that pack
        // settled, so the new map refused every drill in the meantime, and for
        // good if the request hung.
        if (this._drilling) this._abortLevelChange()
        this._resetDrill()
        const token = ++this._geoLoad
        this._mapChangeLoading = token
        let resolved: Awaited<ReturnType<typeof resolveMap>>
        try {
          resolved = await resolveMap(this._mapSource())
        } catch (error) {
          // Superseded before it failed: the newer change reports for itself.
          if (token !== this._geoLoad) return false
          throw error
        } finally {
          if (this._mapChangeLoading === token) this._mapChangeLoading = 0
        }
        // Same race as render(): see the guard there.
        if (this._destroyed) return false
        // A newer map change started while this one loaded, and it draws what
        // the config names now. Drawing this response would put a map on screen
        // that the config no longer asks for, in whichever order the two
        // responses arrive. Returning here, before the camera reset below, is
        // also what keeps a superseded layout from moving the camera.
        if (token !== this._geoLoad) return false
        this.mapId = resolved.id
        this.mapMeta = resolved.meta ?? (resolved.id ? mapMeta(resolved.id) : undefined)
        this.geo = this._ingest(resolved.data, this.mapMeta)
      } else if (drawsDorling) {
        // Only the tilt, or the room above it, changed: the circles keep their
        // seeds, and are solved again first if the same update resized any, so
        // the refit below frames the circles that will be drawn.
        moved = !!this._syncDorling(cold)
      }
      this.labels?.destroy()
      this.annotations?.destroy()
      this._buildViewport()
      // The same step `render()` takes, so a toggle into a Dorling layout draws
      // what a first render with the same options would.
      if (mapChanged || reseed || switchInPlace) this._applyDorling(cold)
    } else if (drawsDorling) {
      // New data, a new gap or new size options: solved again from the same
      // seeds, warm, when it changes any size. The shapes were captured above.
      // A scene solves cold, so it lands where a map opened on it would.
      moved = !!this._syncDorling(cold)
    }

    this._applyTheme()
    this._applyStateVars()
    this.warnings = []
    this._buildSeries()

    if (sizeChanged) {
      // A size given as an option has to be measured to take effect: the viewport,
      // the plot box, the renderer surfaces and every projected coordinate are all
      // derived from it. Only `render()` and the ResizeObserver did that, and the
      // observer only watches when a size is a *string*, so
      // `updateOptions({ chart: { height: 520 } })` changed the config and nothing
      // else, silently. `_relayout` is the path the observer already uses, so a
      // size set as an option and a size set by the container now agree, including
      // on keeping the reader's camera position.
      this._relayout()
    } else {
      // Columns tween only on the same ground, as after `updateSeries`.
      this._columnTween = !rebuilt
      try {
        this._draw()
      } finally {
        this._columnTween = false
      }
      this.renderer?.applyCamera()
      // Showing or hiding a top or bottom legend, or a new map dropping the
      // breadcrumb, changes no size option and still changes the plot's room.
      this._reconcileHeight()
    }

    // Only between two pictures of the same regions. Changing `map` outright
    // shares no keys with what was on screen, so there is nothing to interpolate
    // along and the swap stays a swap.
    // A change made as a cut (`instant`) swaps with no morph at all.
    if (
      !instant &&
      morphFrom &&
      (moved || inFlight) &&
      morphSet &&
      morphSet === this._regionSetId()
    ) {
      this._startMorph(morphFrom)
    }

    // A change of representation is a new view, so the camera goes back to that
    // view's fit. Two ways to get one: the `layout` option, and naming a layout
    // or its boundary pack in `map`, which is why the resolved geometry is asked
    // as well. Without this a geography view zoomed to one island carries its
    // zoom into a hex grid, which turns zoom and pan off, so the reader is left
    // looking at a few cells with no gesture to get out.
    //
    // Except between the boundaries and their Dorling circles, drawn on the
    // same pixels: a circle is seeded where its region's label sat and framed
    // by the box the boundaries were fitted to, so a camera aimed at the north
    // east of one is aimed at the north east of the other, and the reader
    // watches the regions they zoomed into swell in place. Not after a hex
    // grid, a globe (whose circles are seeded from a flat copy), new framing in
    // the same update, or a drill the toggle abandoned.
    const layoutChanged = previousKind !== nextKind || wasGrid !== !!this.mapMeta?.layout
    const samePixels =
      (!drilled || switchInPlace) &&
      !framingChanged &&
      pixelsBefore !== null &&
      pixelsBefore === this._drawnPixels()
    if (layoutChanged && !samePixels) this._resetCameraToFit(this._morph ? this._morphMs() : 0)

    // The interaction tree is plain data (no formatters), so a JSON comparison is
    // exact. Recreating drops any gesture mid-flight, which is why it only happens
    // when these options actually changed.
    //
    // A new map counts too, because the effective gestures are not read from the
    // options alone: a pack can declare itself `fixed` and turn zoom and pan off.
    // Swapping a hex layout for real boundaries leaves `interaction` identical
    // and still has to give the gestures and the zoom controls back.
    // So does a story starting or ceasing to be driven by the page's scroll,
    // which changes the gestures' defaults with `interaction` untouched.
    if (
      mapChanged ||
      this._gesturesForScroll !== this._scrollStory() ||
      JSON.stringify(previous.interaction) !== JSON.stringify(this.config.interaction)
    ) {
      this._attachInteraction()
    } else if (JSON.stringify(previous.locale) !== JSON.stringify(this.config.locale)) {
      // The furniture outside `_draw`: the buttons and the trail are built once
      // and then only retitled, so a new locale has to be handed to them.
      if (this.zoomControls) {
        this.zoomControls.labels = this._text.zoomControls
        this.zoomControls.render(this._zoomControlsState())
      }
      if (this.drillPath.length) this._renderBreadcrumb()
      this._renderStoryControls()
    }
    // Outside the branch above: a projection change can turn a drag into a globe
    // spin with `interaction` untouched, and the surface has to claim that drag.
    this._applyTouchAction()

    this._warnUnimplemented()
    this._warnTiles()
    this._reportDiagnostics()
    this._checkPremium()
    this._evaluateLicense()
    this.emit('updated', { instance: this })
    return true
  }

  /**
   * Draw `series` in place of the configured ones, or the configured ones again
   * for null, without writing either into `userOptions`; see `SceneOverlay`.
   *
   * @param redraw Redraw now, as `updateSeries` does. False only records them,
   *   for a caller about to change level, whose entry into the new level then
   *   draws it in these series from the start.
   */
  private _setSceneSeries(series: readonly Series[] | null, redraw = true): void {
    const overlay: SceneOverlay = { ...this._sceneOverlay }
    if (series) overlay.series = series
    else delete overlay.series
    this._sceneOverlay = overlay
    if (redraw && this.geo && this.renderer) this._redrawSeries(undefined, true)
    else this.config = this._resolveConfig()
  }

  /**
   * Draw the top level in a layout, or in real boundaries for `'none'`, or as
   * `geo.layout` says for null, without writing it into `userOptions`.
   *
   * A layout is a representation of the top level, so the map climbs there
   * first, as a cut: a layout set while drilled would otherwise be applied to
   * the child map, which is what `geo.map` names while drilled. Then the config
   * changes through the overlay and lands through the same path a page's own
   * `geo.layout` change takes, so the fetch, the morph and the camera reset
   * behave identically, and so does a newer change superseding this one while
   * it loads.
   *
   * Latest wins, as for `_drillToPath`: a call for the layout already on its
   * way joins it.
   *
   * @returns Whether the map now shows that layout: false when a newer change
   *   superseded this one, the map was destroyed, or the layout failed to load
   *   (which is reported in the diagnostics, and puts the overlay back).
   */
  private async _setLayout(
    layout: SceneOverlay['layout'] | null,
    { motion = 'full' }: Pick<LevelChangeOptions, 'motion'> = {},
  ): Promise<boolean> {
    if (this._destroyed) return false
    const wanted = layout ?? undefined
    const effective =
      wanted === undefined
        ? (this._baseConfig.geo?.layout ?? null)
        : wanted === 'none'
          ? null
          : wanted

    const run = this._layoutRun
    // By value, never by identity: the options merge copies an object layout
    // on every update, so the scene's `{ type: 'dorling' }` and the one the
    // config holds are equal without being the same object.
    if (run && sameLayout(run.layout, effective)) return run.done
    const token = ++this._layoutToken
    if (!run && sameLayout(effective, this.config.geo?.layout ?? null)) {
      // Nothing to draw differently; the overlay only records who decided it.
      this._sceneOverlay = { ...this._sceneOverlay, layout: wanted }
      if (wanted === undefined) delete this._sceneOverlay.layout
      this.config = this._resolveConfig()
      return true
    }

    // Any trail being walked, or level change on its way, is heading for a level
    // of the representation this replaces.
    this._pathToken++
    if (this._drilling) this._abortLevelChange()

    // Recorded before the climb below yields, so that a call made in that gap
    // sees this one on its way: one for the same layout joins it, and any other
    // takes the next token, which this one checks when it wakes.
    const record: { layout: LayoutOption | null; done: Promise<boolean> } = {
      layout: effective,
      done: Promise.resolve(false),
    }
    record.done = this._landLayout(wanted, motion, token, record)
    this._layoutRun = record
    try {
      return await record.done
    } finally {
      if (this._layoutRun === record) this._layoutRun = null
    }
  }

  /** The body of `_setLayout` from its climb on, for the layout change `token`. */
  private async _landLayout(
    wanted: SceneOverlay['layout'],
    motion: NonNullable<LevelChangeOptions['motion']>,
    token: number,
    record: { layout: LayoutOption | null; done: Promise<boolean> },
  ): Promise<boolean> {
    if (this._drillStack.length) {
      await this._climb(Infinity, { motion: 'cut', settle: false, announce: false })
      // A newer layout arrived while the climb yielded, and has already set the
      // overlay and the config its own way.
      if (this._destroyed || token !== this._layoutToken) return false
    }

    const before = this._sceneOverlay
    const previous = this.config
    const overlay: SceneOverlay = { ...before, layout: wanted }
    if (wanted === undefined) delete overlay.layout
    this._sceneOverlay = overlay
    this.config = this._resolveConfig()

    const pending = this._deferToRender(previous)
    if (pending) {
      return pending.then(
        () => !this._destroyed,
        () => false,
      )
    }
    // Cold: a scene lands on the circles a map opened on it draws, not on a
    // packing warmed from whichever scene came before.
    return this._applyConfigChange(previous, { instant: motion === 'cut', cold: true }).catch(
      (error: unknown) => {
        // Only the change still current speaks for the overlay: a superseded
        // one failing says nothing about the layout now on its way.
        if (this._layoutRun === record && !this._destroyed) {
          this._sceneOverlay = before
          this.config = this._resolveConfig()
          this.warnings.push(
            `the scene layout could not be drawn: ${(error as Error)?.message ?? String(error)}`,
          )
          this._reportDiagnostics()
        }
        return false
      },
    )
  }

  toggleSelection(key: string): this {
    if (!key) return this
    if (this.selection.has(key)) {
      this.selection.delete(key)
    } else if (this.config.interaction.selection?.multiple === false) {
      this.selection.clear()
      this.selection.add(key)
    } else {
      this.selection.add(key)
    }
    this._selectionChanged()
    return this
  }

  setSelection(keys: readonly string[]): this {
    this.selection = new Set(keys ?? [])
    this._selectionChanged()
    return this
  }

  clearSelection(): this {
    return this.setSelection([])
  }

  /**
   * Restyle, announce, and propagate to the link group.
   *
   * @param source Instance the change originated from. A selection arriving from a
   *   peer is applied and re-emitted locally but never rebroadcast, which is what
   *   keeps a bidirectional group from ringing.
   */
  private _selectionChanged(source: string = this.getInstanceId()): void {
    this._applySelectionStyles()
    this._refreshLabelInk()
    this.emit('selectionChange', { ids: [...this.selection], source })
    if (source === this.getInstanceId()) this._broadcastSelection()
  }

  private _applySelectionStyles(): void {
    if (!this.renderer || !this.geo) return
    const active = this.config.states.active ?? {}
    // Dimming the rest is what makes a selection legible at all on a dense map: an
    // outline on 3 of 3,000 counties is nearly invisible, while 2,997 dimmed ones
    // read instantly. Done with a class so it costs one write per mark and the
    // original opacity is simply uncovered again when the selection clears.
    const muting = this.selection.size > 0 && (this.config.states.muted?.opacity ?? 0.25) < 1

    for (const series of this.renderTargets) {
      if (series.kind !== 'features') continue

      for (const feature of this.geo.features) {
        const path = this.renderer.pathFor(series.id, feature.key || feature.index)
        if (!path) continue
        const selected = this.selection.has(feature.key)
        path.classList.toggle('is-selected', selected)
        path.classList.toggle('is-muted', muting && !selected)
        // A region's columns stand over its dots, so they step back with it.
        for (const face of this.renderer.columnsFor(series.id, feature.key || feature.index)) {
          face.classList.toggle('is-muted', muting && !selected)
        }
        if (selected && active.enabled !== false) {
          path.setAttribute('stroke', this._selectedStroke())
          path.setAttribute('stroke-width', String(active.strokeWidth ?? 1.5))
        } else {
          path.setAttribute('stroke', series.config.stroke?.color ?? 'none')
          path.setAttribute('stroke-width', String(series.config.stroke?.width ?? 0.5))
        }
      }
    }

    // The element is found by its own key and the selection is matched on the
    // row's key, the one the page gave (see `series/keys`). Selection ids are
    // public (`selectionChange`, linked maps, `setSelection`), so they have to
    // be keys the page wrote: rows that share an id or name select together,
    // as one id from a map linked by name has to light up every row it names.
    // Rows the page means to select one at a time need ids of their own.
    for (const series of this.series) {
      if (series instanceof BubbleSeries) {
        for (const item of series.items) {
          const el = this.renderer.symbolFor(series.id, item.markKey)
          if (!el) continue
          const selected = this.selection.has(item.key)
          el.classList.toggle('is-selected', selected)
          el.classList.toggle('is-muted', muting && !selected)
          el.setAttribute(
            'stroke',
            selected ? this._selectedStroke() : (series.config.stroke?.color ?? '#ffffff'),
          )
          el.setAttribute(
            'stroke-width',
            String(selected ? (active.strokeWidth ?? 2) : (series.config.stroke?.width ?? 1)),
          )
        }
        continue
      }

      if (series instanceof MarkerSeries || series instanceof SpikeSeries) {
        const find =
          series instanceof SpikeSeries
            ? (key: string) => this.renderer?.spikeFor(series.id, key)
            : (key: string) => this.renderer?.markGroupFor(series.id, key)
        for (const item of series.items) {
          const el = find(item.markKey)
          if (!el) continue
          const selected = this.selection.has(item.key)
          el.classList.toggle('is-selected', selected)
          el.classList.toggle('is-muted', muting && !selected)
        }
        continue
      }
    }
  }

  // --- box selection and linked maps ----------------------------------------

  private _handleSelectBox(box: SelectBox | null, phase: SelectBoxPhase, additive: boolean): void {
    this.renderer?.drawSelectBox(phase === 'move' ? box : null)
    if (phase !== 'end' || !box) return
    this._selectInBox(box, additive)
  }

  /**
   * Select everything whose anchor falls inside a screen-space box.
   *
   * **Anchors, not bounding boxes.** A feature's bbox is the wrong test: Alaska's
   * spans the Pacific, so any box touching the Aleutians would select it, and a box
   * over the Great Lakes would select half a dozen states it does not visibly
   * cover. Testing the label anchor (the point already computed for labelling, which
   * sits inside the shape) matches what the reader thinks they are enclosing.
   *
   * A box that catches nothing clears the selection, which is the only obvious way
   * a reader can undo one.
   */
  private _selectInBox(box: SelectBox, additive: boolean): void {
    const a = this.viewport.screenToWorld(box[0])
    const b = this.viewport.screenToWorld(box[1])
    const x0 = Math.min(a[0], b[0])
    const x1 = Math.max(a[0], b[0])
    const y0 = Math.min(a[1], b[1])
    const y1 = Math.max(a[1], b[1])
    const inside = (p: [number, number] | undefined) =>
      !!p && p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1

    const keys = new Set<string>(additive ? this.selection : [])

    for (const series of this.renderTargets) {
      // The basemap is substrate, not data: selecting a country drawn only so the
      // bubbles have a coastline to sit on cannot filter anything, and its keys
      // would pollute a linked group. Clicking it still selects it.
      if (series instanceof BaseFeatures) continue

      if (series.kind === 'features') {
        for (const feature of this.geo?.features ?? []) {
          if (feature.key && inside(this.anchors.get(feature.index)?.world)) keys.add(feature.key)
        }
        continue
      }
      for (const item of (series as ItemSeries).items) {
        if (item.key && inside(item.anchor)) keys.add(item.key)
      }
    }

    this.setSelection([...keys])
  }

  /**
   * Push this map's selection to the others in its `link.group`.
   *
   * Peers are read from their live config rather than from what they registered
   * with, so a group changed through `updateOptions` takes effect.
   */
  private _broadcastSelection(): void {
    const group = this.config.link?.group
    if (!group) return
    const filter = this.config.link?.filter ?? 'bidirectional'
    if (filter !== 'bidirectional' && filter !== 'emit') return

    const ids = [...this.selection]
    for (const entry of GLOBAL.instances) {
      const peer = entry.instance
      if (!peer || peer === this || peer.config.link?.group !== group) continue
      const peerFilter = peer.config.link?.filter ?? 'bidirectional'
      if (peerFilter !== 'bidirectional' && peerFilter !== 'receive') continue
      peer._receiveSelection(ids, this.getInstanceId())
    }
  }

  private _receiveSelection(ids: readonly string[], source: string): void {
    this.selection = new Set(ids)
    this._selectionChanged(source)

    // Cross-filtering only works when keys mean the same thing on both maps, and
    // the failure is silent: the other map dims everything and highlights nothing.
    if (ids.length && !this._matchesAnyKey(ids) && this._isDebug() && !this._warnedLinkKeys) {
      this._warnedLinkKeys = true
      console.warn(
        `ApexMaps: received ${ids.length} selected id(s) from link group "${this.config.link?.group}", ` +
          'none of which match a key on this map. Cross-filtering needs both maps keyed the same way.',
      )
    }
  }

  private _matchesAnyKey(ids: readonly string[]): boolean {
    const wanted = new Set(ids)
    for (const feature of this.geo?.features ?? []) if (wanted.has(feature.key)) return true
    for (const series of this.series) {
      if (series.kind === 'features') continue
      for (const item of (series as ItemSeries).items) {
        if (wanted.has(item.key)) return true
      }
    }
    return false
  }

  /**
   * Frame a feature by key. Resolves `true` once the camera has arrived, and
   * `false` if the key is not on this level or the move was interrupted.
   */
  async frameFeature(
    key: string,
    options: {
      padding?: Padding
      duration?: number
      transition?: ViewTransition
    } = {},
  ): Promise<boolean> {
    // Quietly, unlike `setView`: asking for a key the level lacks has always
    // been a plain no, and callers rely on it to probe.
    const feature = this.geo?.features.find((f) => f.key === key)
    if (!feature?.geometry || !this.camera) return false
    const target = this._cameraForView({ fit: [key], padding: options.padding })
    if (!target) return false
    return this._moveCamera(target, options)
  }

  /**
   * Move to an absolute view: frame data, features, a box or the world, centre
   * on a place at a zoom, or turn the sphere to a rotation. The same view lands
   * in the same place from wherever the map is, which is what separates it from
   * the relative camera calls.
   *
   * Resolves `true` once the view has landed, and `false` when the move was
   * interrupted (a gesture, another move) or the view could not be resolved, in
   * which case the reason is in the diagnostics.
   *
   * `zoom` here is the camera scale, as `map.zoom` reports it, not the web-map
   * level in `getView().zoom`, so `setView(getView())` is not a round trip.
   */
  async setView(view: ViewTarget, options: SetViewOptions = {}): Promise<boolean> {
    if (this._destroyed || !this.camera || !this.geo) return false
    const target = this._cameraForView(view, 'setView')
    if (!target) return false
    // A pan or spin still coasting writes the camera from its own frame loop,
    // which `camera.stop()` does not reach, and would drag the move off course.
    this.zoomPan?.stop()
    this.globe?.stop()
    return this._moveCamera(target, options)
  }

  /** Run a resolved move with the named transition. */
  private _moveCamera(
    target: CameraTarget,
    {
      transition = 'fly',
      duration,
      ease,
    }: { transition?: ViewTransition; duration?: number; ease?: string },
  ): Promise<boolean> {
    const camera = this.camera
    if (!camera) return Promise.resolve(false)
    if (transition === 'jump') {
      camera.jumpTo(target)
      return Promise.resolve(true)
    }
    if (transition === 'ease') return camera.easeTo({ ...target, duration, ease })
    return camera.flyTo({ ...target, duration, ease })
  }

  /**
   * The camera move that lands on a view, measured now against the level on
   * screen, or null when the view cannot be resolved.
   *
   * @param warn Explain a view that cannot be honoured in the diagnostics, each
   *   note starting with this. Off for `frameFeature`, whose callers have
   *   always probed keys quietly.
   */
  private _cameraForView(view: ViewTarget, warn: string | false = false): CameraTarget | null {
    // Collected and reported once at the end: the report prints every warning
    // and join line the map has, so reporting per note would print the whole
    // group again for each one, and a note already on the list adds nothing.
    let added = false
    const note = (message: string) => {
      if (!warn) return
      const line = `${warn}: ${message}`
      if (this.warnings.includes(line)) return
      this.warnings.push(line)
      added = true
    }
    try {
      return this._resolveView(view, note)
    } finally {
      if (added) this._reportDiagnostics()
    }
  }

  /** The body of `_cameraForView`, reporting what it cannot honour to `note`. */
  private _resolveView(view: ViewTarget, note: (message: string) => void): CameraTarget | null {
    const camera = this.camera
    if (!camera || !this.geo) return null
    const vp = this.viewport
    const { fit, center, rotate, zoom, padding } = (view ?? {}) as {
      fit?: unknown
      center?: unknown
      rotate?: unknown
      zoom?: unknown
      padding?: Padding
    }

    if (fit !== undefined && center !== undefined) {
      note('a view takes fit or center, not both, so this one was not applied.')
      return null
    }
    let turn: Rotation | undefined
    if (rotate !== undefined) {
      const angles = rotationOf(rotate)
      if (!angles) {
        note(`rotate ${JSON.stringify(rotate)} is not [lambda, phi] or [lambda, phi, gamma].`)
        return null
      }
      if (vp.rotatable) turn = angles
      else note('rotate was ignored: this projection cannot be turned.')
    }
    if (zoom !== undefined && !(typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0)) {
      note(`zoom ${JSON.stringify(zoom)} is not a positive number, so this view was not applied.`)
      return null
    }
    const scale = (k: number) => {
      const { minZoom, maxZoom } = camera.options
      const clamped = Math.min(maxZoom, Math.max(minZoom, k))
      if (clamped !== k) {
        note(`zoom ${k} is outside interaction.zoom min and max, so it was clamped to ${clamped}.`)
      }
      return clamped
    }
    // On a globe a place or a fit decides which way the sphere faces, so only
    // the roll of a `rotate` given with one can apply.
    const facingDecided =
      vp.supportsRecentre() && (center !== undefined || (fit ?? 'world') !== 'world')
    if (turn && facingDecided && (turn[0] !== 0 || turn[1] !== 0)) {
      note(
        'on a globe the fit or center decides lambda and phi, so only the gamma of rotate applies.',
      )
    }

    if (fit !== undefined) {
      if (zoom !== undefined) note('zoom was ignored: a fit decides its own zoom.')
      return this._cameraForFit(fit, padding ?? 24, turn, note)
    }
    if (padding !== undefined) note('padding was ignored: it only applies to a fit.')

    if (center !== undefined) {
      if (!isLonLatPair(center)) {
        note(`center ${JSON.stringify(center)} is not [longitude, latitude].`)
        return null
      }
      return { center: [center[0], center[1]], zoom: scale((zoom as number) ?? 1), rotate: turn }
    }

    if (rotate !== undefined) {
      // From the opening framing, scaled about the middle of the plot, rather
      // than about wherever the reader has panned to: that is what keeps a turn
      // the same view from any starting point.
      const k = scale((zoom as number) ?? 1)
      const cx = vp.width / 2
      const cy = vp.height / 2
      return { k, x: cx * (1 - k), y: cy * (1 - k), rotate: turn }
    }

    note('a view needs one of fit, center or rotate.')
    return null
  }

  /**
   * The move that frames `fit`, with `padding`, on the level on screen.
   *
   * Extracted from `frameFeature`, which now comes through here with one key,
   * so the two cannot disagree.
   */
  private _cameraForFit(
    fit: unknown,
    padding: Padding,
    turn: Rotation | undefined,
    note: (message: string) => void,
  ): CameraTarget | null {
    const camera = this.camera
    const geo = this.geo
    if (!camera || !geo) return null
    const vp = this.viewport

    let object: unknown
    if (fit === 'data') object = geo.collection
    else if (fit === 'world') object = { type: 'Sphere' as const }
    else if (
      Array.isArray(fit) &&
      fit.length === 4 &&
      fit.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      object = bboxToPolygon(fit as [number, number, number, number])
    } else if (Array.isArray(fit) && fit.length && fit.every((k) => typeof k === 'string')) {
      // The first feature per key, as `frameFeature` has always taken. Measured
      // on the normalized geometry, never `raw`: raw may carry unrepaired
      // winding, which d3-geo reads as the inverse of the intended polygon.
      const found: {
        type: 'Feature'
        geometry: NormalizedFeature['geometry']
        properties: object
      }[] = []
      const missing: string[] = []
      for (const key of fit as string[]) {
        const feature = geo.features.find((f) => f.key === key)
        if (feature?.geometry)
          found.push({ type: 'Feature', geometry: feature.geometry, properties: {} })
        else missing.push(key)
      }
      if (missing.length) {
        note(`fit names ${missing.map((k) => `"${k}"`).join(', ')}, not on the level on screen.`)
      }
      if (!found.length) return null
      object = found.length === 1 ? found[0] : { type: 'FeatureCollection', features: found }
    } else {
      note(
        `fit ${JSON.stringify(fit)} is not 'data', 'world', a [west, south, east, north] box or a list of keys.`,
      )
      return null
    }

    if (vp.supportsRecentre() && fit !== 'world') {
      // On a globe what is framed may be behind the planet, where it projects to
      // nothing and there is no box to fit. So the turn is decided first, from
      // geography rather than pixels, and the framing is measured against the
      // sphere as it will be once the turn lands.
      const center = Viewport.centroid(object)
      if (center.every(Number.isFinite)) {
        const facing = vp.rotationFor(center)
        const rotation: Rotation = turn ? [facing[0], facing[1], turn[2]] : facing
        const next = this._underTurn(rotation, () => {
          const bounds = vp.measure(object)
          return bounds ? camera.cameraForBounds(bounds, { padding }) : null
        })
        if (!next) return null
        return { center, zoom: next.k, rotate: turn ? rotation : undefined }
      }
    }

    // Seam-aware: Russia or Fiji, cut at the antimeridian, would otherwise
    // measure as the whole width of the map and frame the world.
    const measure = () => {
      const bounds = vp.frameBounds(object)
      return bounds ? camera.cameraForBounds(bounds, { padding }) : null
    }
    const next = turn ? this._underTurn(turn, measure) : measure()
    if (!next) return null
    return turn ? { ...next, rotate: turn } : next
  }

  /**
   * Run `fn` with the viewport turned to `rotation`, then turn it back. Like
   * `viewport.underRotation`, except that the viewport's own record of its
   * rotation moves too, which the seam test in `frameBounds` reads.
   */
  private _underTurn<T>(rotation: Rotation, fn: () => T): T {
    const vp = this.viewport
    const previous = vp.rotation
    vp.setRotation(rotation)
    try {
      return fn()
    } finally {
      vp.setRotation(previous)
    }
  }

  /**
   * The projection's rotation, `[lambda, phi, gamma]` in degrees. `[0, 0, 0]`
   * on a projection that cannot rotate.
   */
  get rotation(): [number, number, number] {
    const [lambda, phi, gamma] = this.viewport.rotation
    return [lambda, phi, gamma]
  }

  /**
   * Turn the globe to an absolute rotation, as a drag would.
   *
   * Note that this is not the camera: it moves the sphere under the projection
   * rather than the viewer over the map, so it reprojects rather than
   * transforms. On a projection that cannot rotate it does nothing.
   */
  rotateTo(angles: readonly [number, number, number?]): this {
    if (!this.viewport.rotatable) return this
    this.globe?.stop()
    this.viewport.setRotation([angles[0] ?? 0, angles[1] ?? 0, angles[2] ?? 0])
    if (this.rendered) {
      this._redrawRotated()
      this.emit('rotate', { rotate: this.viewport.rotation })
      this._emitViewChange()
    }
    return this
  }

  /**
   * Step the zoom in by `interaction.zoom.step` (1.6 by default), about the
   * centre of the plot. What the `+` control does, so a host that renders its own
   * chrome behaves identically to the built-in one.
   */
  zoomIn(): this {
    this._zoomStep(1)
    return this
  }

  /** Step the zoom out. See {@link zoomIn}. */
  zoomOut(): this {
    this._zoomStep(-1)
    return this
  }

  /** The camera's current scale, 1 at the opening fit. */
  get zoom(): number {
    return this.viewport.camera.k
  }

  /**
   * Reset the camera to the initial fit, and a spun globe to the rotation it
   * opened at: on an orthographic the spin *is* where the reader has navigated
   * to, so resetting the camera alone would leave the map where they left it.
   *
   * Resolves `true` once the camera has arrived, `false` if it was interrupted.
   */
  async resetView(
    options: {
      padding?: Padding
      duration?: number
      transition?: ViewTransition
    } = {},
  ): Promise<boolean> {
    if (!this.camera || !this.geo) return false
    if (this.viewport.rotatable && !sameRotation(this.viewport.rotation, this._initialRotation)) {
      this.rotateTo(this._initialRotation)
    }
    const { padding, transition = 'fly', duration } = options
    // The opening view is the identity camera: the projection was fitted to
    // whatever `_buildViewport` chose (a pack's recommended box, `geo.view.fit`,
    // the world or the data) and the camera started untouched over it. Refitting
    // the whole collection instead let outlying geometry, Réunion on a map of
    // Europe or everything outside a requested box, decide the frame, and the
    // minimum zoom then clamped it off-centre. A padding other than the fit's
    // own is the one case that needs measuring, and it measures the same target.
    let next: CameraState = { k: 1, x: 0, y: 0 }
    if (padding !== undefined) {
      const bounds = this.viewport.frameBounds(this._fitTarget ?? this.geo.collection)
      if (!bounds) return false
      // Through the camera, which keeps a fit below the minimum zoom centred.
      next = this.camera.cameraForBounds(bounds, { padding })
    }
    return this._moveCamera(next, { transition, duration })
  }

  /**
   * The join diagnostic for a series, as data. The console version prints
   * automatically in dev mode; this is the programmatic form for tests and CI.
   */
  diagnoseJoin(seriesIndex = 0): JoinResult | null {
    const series = this.series[seriesIndex]
    if (!series) return null
    return 'join' in series ? (series.join ?? null) : null
  }

  /**
   * Serialise the effective spec. The round-trip that later makes saved
   * dashboards, static export and agent authoring possible.
   */
  toSpec(): ApexMapsOptions {
    // The page's options, not what a story scene has laid over them: the scenes
    // are in the spec already, and a spec saved mid-story has to rebuild the
    // story rather than freeze one of its scenes into the base options.
    let spec = this._baseConfig
    // For the same reason the level on screen, while a scene owns it, is not the
    // map the spec names. A drill rewrites `geo.map` to the child's, so the map
    // the page gave is read from the top of the trail instead.
    const top = this._drillStack[0]
    if (this._sceneOverlay && top) spec = { ...spec, geo: { ...spec.geo, map: top.mapSource } }
    return JSON.parse(
      JSON.stringify(spec, (_key, value) => (typeof value === 'function' ? undefined : value)),
    ) as ApexMapsOptions
  }

  // --- export ---------------------------------------------------------------

  /**
   * The current view as a standalone SVG document.
   *
   * Computed styles are inlined, so dark mode, custom properties and everything
   * else the stylesheet decides survive leaving the page. The legend and
   * tooltips are HTML outside the SVG, so the export is the map plot itself.
   */
  getSvgString(options: ExportOptions = {}): string {
    return serializeSvg(this._exportRoot(), options)
  }

  /**
   * The live SVG, ready to have its styles read for an export.
   *
   * An export reads computed styles, and during the entrance fade those hold the
   * fade's current frame: the mark layers at opacity 0, or a fraction of 1,
   * which the file would keep with no animation left to lift it. Whoever exports
   * straight after `render()` (a report, a thumbnail, a server-side capture) is
   * asking for the map, not its first frame, so the fade is finished here, on
   * screen too. Only the entrance: a travelling flow is exported as it stands on
   * purpose (see `export/Exporter`).
   */
  private _exportRoot(): SVGSVGElement {
    const root = this.renderer?.root
    if (!root) {
      throw new Error('Nothing to export yet: render() must complete first.')
    }
    // A layout morph is finished for the same reason. Its frames are written
    // straight into each region's path, so a file made mid-flight kept regions
    // halfway between two representations, with nothing in the file to land
    // them. Stopping it puts every region on the shape it was heading for.
    this._morph?.destroy()
    this._morph = null
    if (this._enterTimer !== null) {
      clearTimeout(this._enterTimer)
      this._enterTimer = null
      this.element.classList.remove('apexmaps--enter')
    }
    // The same for columns mid-grow or mid-tween: their outlines are attributes,
    // so the file would keep whatever frame the export landed on.
    this._settleColumns()
    return root
  }

  /** Download the current view as an `.svg` file. */
  exportSVG(options: ExportOptions = {}): void {
    const markup = this.getSvgString(options)
    const payload =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
    download(payload, `${this._exportFilename(options)}.svg`)
  }

  /**
   * Download the current view as a `.png`.
   *
   * `scale` multiplies pixel density (default 2, which survives print and
   * retina). The background defaults to the container's own, falling back to
   * white, so a dark-mode map arrives dark rather than as pale strokes on
   * transparency.
   */
  async exportPNG(options: ExportOptions = {}): Promise<void> {
    const blob = await this._exportRaster(options)
    const payload =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? blob
        : await blobToDataUrl(blob)
    download(payload, `${this._exportFilename(options)}.png`)
  }

  /**
   * The current view as a PNG data URI, for embedding rather than downloading.
   * Mirrors `chart.dataURI()` in core apexcharts.
   */
  async dataURI(options: ExportOptions = {}): Promise<{ imgURI: string }> {
    const blob = await this._exportRaster(options)
    return { imgURI: await blobToDataUrl(blob) }
  }

  private async _exportRaster(options: ExportOptions): Promise<Blob> {
    const background =
      options.background ??
      inheritedBackground(this.element) ??
      this._theme?.rasterPaper ??
      '#ffffff'
    // Image fill files are embedded first, since the rasterizer can fetch none of
    // them. The root is asked for again afterwards: the map may have been
    // destroyed while the files were in flight.
    const embedded = await embedImages(this._exportRoot(), (url) => {
      if (this._isDebug()) {
        console.warn(
          `ApexMaps: the image fill "${url}" could not be read for the PNG export, so its ` +
            'regions export as their background colour. A file on another origin needs CORS headers.',
        )
      }
    })
    const markup = serializeSvg(this._exportRoot(), { ...options, background }, embedded)
    return rasterize(markup, {
      width: this.viewport.width,
      height: this.viewport.height,
      scale: options.scale,
    })
  }

  private _exportFilename(options: ExportOptions): string {
    if (options.filename) return options.filename
    return this.mapId ? `apexmaps-${this.mapId.replace(/[^\w.-]+/g, '-')}` : 'apexmaps'
  }

  // --- events ---------------------------------------------------------------

  /**
   * What is on screen now, in the shape the `viewChange` event carries. For a
   * host that subscribes after the first render and needs a starting point.
   */
  getView(): ViewChangePayload {
    return {
      bounds: this.viewport.visibleBounds(),
      center: this.viewport.center(),
      zoom: this.viewport.webZoom(),
      k: this.viewport.camera.k,
      rotate: this.rotation,
    }
  }

  /**
   * `viewChange`, but only when someone is listening: the bounds are sampled
   * across the plot, which is cheap once and wasteful sixty times a second for
   * nobody.
   */
  private _emitViewChange(): void {
    if (!this.rendered || this._destroyed) return
    const configured = typeof this.config.chart?.events?.viewChange === 'function'
    if (!configured && !this._listeners.viewChange?.length) return
    this.emit('viewChange', this.getView())
  }

  on<K extends ApexMapsEventName>(event: K, handler: (payload: ApexMapsEventMap[K]) => void): this {
    if (typeof handler !== 'function') return this
    const list = (this._listeners[event] ??= [])
    list.push(handler as (payload: never) => void)
    return this
  }

  off<K extends ApexMapsEventName>(
    event: K,
    handler?: (payload: ApexMapsEventMap[K]) => void,
  ): this {
    if (!this._listeners[event]) return this
    if (!handler) delete this._listeners[event]
    else this._listeners[event] = this._listeners[event]!.filter((h) => h !== handler)
    return this
  }

  emit<K extends ApexMapsEventName>(event: K, payload?: ApexMapsEventMap[K]): void {
    const configHandler = this.config.chart?.events?.[event]
    if (typeof configHandler === 'function') {
      try {
        ;(configHandler as (p: unknown) => void)(payload)
      } catch (error) {
        console.error(`ApexMaps: error in chart.events.${event} handler`, error)
      }
    }
    for (const handler of this._listeners[event] ?? []) {
      try {
        ;(handler as (p: unknown) => void)(payload)
      } catch (error) {
        console.error(`ApexMaps: error in "${event}" listener`, error)
      }
    }
  }

  // --- diagnostics and licensing -------------------------------------------

  private _isDebug(): boolean {
    const flag = this.config.debug?.enabled
    if (flag === true) return true
    if (flag === false) return false
    if (typeof location === 'undefined') return false
    return (
      /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === 'file:'
    )
  }

  /**
   * Warn about options that are declared in the public tree but not implemented.
   *
   * These are worse than absent: a caller can set them and get silence. Until
   * each is built or withdrawn, setting one says so in the dev diagnostics.
   * Checked against `userOptions`, because the resolved config always carries
   * the defaults and cannot say what the caller asked for.
   */
  private _warnUnimplemented(): void {
    const o = this.userOptions
    if (o.geo?.boundaries !== undefined) {
      this.warnings.push(
        'geo.boundaries is not a rendering policy yet; packs record their boundary policy in mapMeta()',
      )
    }
    // The story's own checks ride along here, because this runs on every
    // render and options change, right before the diagnostics are reported.
    this.warnings.push(...this._storyResolution().warnings)
    this.warnings.push(...(this._storyDrivers?.warnings ?? []))
    if (this._scrollStory() && o.interaction?.zoom?.wheel === true) {
      this.warnings.push(
        'interaction.zoom.wheel is on in a scroll story, so the wheel over the pinned map zooms it instead of scrolling the story on.',
      )
    }
    this._warnModules()
  }

  /**
   * Say which registered modules this map cannot use because they were built
   * for another contract. The map draws as if they were missing.
   */
  private _warnModules(): void {
    for (const module of this._moduleMismatch.values()) {
      this.warnings.push(moduleNote({ kind: 'mismatch', module, core: VERSION }))
    }
  }

  /**
   * Look for opt-in modules registered since the last pass and attach them to
   * this map. A map never swaps or drops a module once attached. Reads only
   * the `globalThis` slot, so it is safe under SSR. Returns true when it
   * attached a module on this call (for tests).
   */
  private _syncModules(): boolean {
    let attached = false
    for (const name of MODULE_NAMES) {
      if (this._attached.has(name)) continue
      const found = findModule(name)
      if (!found) continue
      if ('mismatch' in found) {
        this._moduleMismatch.set(name, found.mismatch)
        continue
      }
      this._moduleMismatch.delete(name)
      this._attached.set(name, found.module)
      attached = true
      // Mounted already: the sheet goes in now, else `_mountShell` adds it.
      if (this._releaseCss) this._injectModuleCss(name, found.module)
    }
    return attached
  }

  /** Add a module's sheet after the core sheet in this map's root: one use per module per map. */
  private _injectModuleCss(name: ModuleName, module: ApexMapsModule<ModuleName, any, any>): void {
    if (this._moduleCss.has(name)) return
    const release = injectStyle(this.element, `apexmaps-styles-${name}`, module.css, {
      after: 'apexmaps-styles',
    })
    this._moduleCss.set(name, release)
  }

  /**
   * Print join diagnostics and cartographic advice.
   *
   * Dev-mode only and grouped, so it is useful during development and invisible in
   * production. This is the cheapest high-goodwill feature in the product: it turns
   * "my map is grey" from an hour of string-diffing into a one-line answer.
   */
  private _reportDiagnostics(): void {
    if (!this._isDebug()) return

    const lines: string[] = []
    for (const warning of this.warnings) lines.push(`  ${warning}`)

    for (const series of this.series) {
      const join = 'join' in series ? series.join : null
      if (join && this.config.debug?.joinDiagnostics !== false) {
        if (join.unmatchedData.length > 0 || join.applied.length > 0 || join.matched === 0) {
          lines.push(join.report())
          // One data array covering several levels is the declarative way to feed a
          // drilldown, and it leaves every other level's rows unmatched here. Saying
          // so keeps a normal setup from reading as a broken join.
          if (join.unmatchedData.length > 0 && drilldownOf(series)) {
            lines.push(
              '  this series has a drilldown, so rows belonging to other levels are expected to be unmatched here',
            )
          }
        }
      }
      for (const note of series.advise()) lines.push(`  advice: ${note}`)
    }

    if (!lines.length) return
    const label = `ApexMaps diagnostics (${this.getInstanceId()})`
    if (typeof console.groupCollapsed === 'function') {
      console.groupCollapsed(label)
      console.log(lines.join('\n'))
      console.groupEnd()
    } else {
      console.log(`${label}\n${lines.join('\n')}`)
    }
  }

  /**
   * Declare which premium features this spec actually uses.
   *
   * Called on render and on every options change, so a map that gains a story
   * context or a link group later is evaluated then rather than staying on
   * whatever the first render decided.
   */
  private _checkPremium(): void {
    // Rebuilt, not accumulated. Every gate reads the resolved config, so the
    // answer is recomputable, and the alternative is a watermark that survives the
    // removal of the option that earned it. `_evaluateLicense` is only reached
    // from `_requirePremium` (which has just added an entry) or after this method
    // returns, so clearing here cannot flicker a watermark off mid-pass.
    this._premiumUsed.clear()
    for (const feature of this._configPremium()) this._requirePremium(feature)
  }

  /**
   * The premium features the current options put into use, without recording
   * them. `_checkPremium` records these after a render; the keyless notice also
   * reads them for a map whose geometry is still loading.
   *
   * @param meta The geometry's provenance, which answers the grid-layout gate.
   *   Defaults to the drawn map's.
   */
  private _configPremium(meta: MapMeta | undefined = this.mapMeta): PremiumFeature[] {
    // The page's own options, not what a scene lays over them, with every
    // scene's series and layout counted alongside: a licensed series type or a
    // grid layout in any scene is used by the story, so the verdict is the same
    // on every scene and never changes as the reader moves through it.
    const config = this._baseConfig
    const scenes: { series?: unknown; layout?: unknown }[] = hasScenes(config.story)
      ? ((config.story?.scenes ?? []) as unknown as { series?: unknown; layout?: unknown }[])
      : []
    const used: PremiumFeature[] = []
    const use = (feature: PremiumFeature) => used.push(feature)

    // `context: 'story'` stays an alias, from before the story engine existed.
    if (config.chart.context === 'story' || scenes.length) use('story')
    if (config.link?.group) use('linkGroup')
    // Configured, not drawn: a map below `minZoom`, or briefly on a projection
    // the tiles cannot use, would otherwise gain and lose the watermark as the
    // reader zooms, and the answer would stop being recomputable from the config.
    if (config.geo?.tiles?.url) use('tiles')

    const annotations = config.annotations
    if (
      (annotations?.points?.length ?? 0) > 0 ||
      (annotations?.features?.length ?? 0) > 0 ||
      (annotations?.areas?.length ?? 0) > 0
    ) {
      use('annotations')
    }

    // By the name the caller asked for, so every built-in stays free, including
    // the one a map's metadata recommends, and only a projection that arrived
    // through `registerProjection` is licensed.
    const projection = config.geo?.projection
    const projectionName = typeof projection === 'string' ? projection : projection?.name
    if (projectionName && isCustomProjection(projectionName)) {
      use('customProjection')
    }

    // Read off the resolved geometry rather than off `geo.layout`, which is the
    // one gate here that cannot be answered from the config alone. There are
    // three ways to end up drawing a grid layout: `layout: 'hex'`, naming the
    // layout id (`map: 'us/states@hex'`), and `registerLayout` with a table of
    // your own. All three are the same feature, and the option is only present
    // for the first, so gating on it would leave two free routes to a licensed
    // representation. `mapMeta` is set before `_checkPremium` runs on every path
    // that can change the map, so the answer stays recomputable.
    //
    // A Dorling layout is the one grid-layout route the geometry cannot answer
    // for while it loads: it is computed from the boundaries once they arrive,
    // so the pending meta is the boundary pack's, which has no `layout`. The
    // option answers instead, on the same "configured counts as used" rule as
    // tiles and drilldown, so a keyless page is already due its watermark
    // while the map is loading.
    if (meta?.layout || layoutKind(config.geo?.layout) === 'dorling') use('gridLayout')
    else if (scenes.length) {
      // While a scene draws real boundaries or a drilled level, the geometry
      // on screen has no layout, but the story still draws one somewhere. Read
      // off the resolved scenes, which have already dropped a layout the map
      // does not have, as drawing it would. Every layout kind there is (the
      // hex grid and the Dorling circles) is priced as a grid layout, so any
      // scene layout counts, by kind, whether written as a name or as an
      // options object. A layout kind priced otherwise has to be told apart
      // here.
      const top = this._drillStack[0]?.mapMeta ?? meta
      const layouts = this._storyResolution().states.some(
        (s) => layoutKind(s.effectiveLayout) !== null,
      )
      if (layouts || top?.layout) use('gridLayout')
    }

    // A scene's series are as the page wrote them, so the type may be left to
    // `chart.type`, as it is for configured ones.
    const sceneSeries = scenes
      .flatMap((scene) => (Array.isArray(scene?.series) ? (scene.series as Series[]) : []))
      .filter((series) => !!series && typeof series === 'object')
      .map((series) => ({ ...series, type: series.type ?? config.chart.type ?? 'choropleth' }))
    const allSeries = [...(config.series ?? []), ...sceneSeries] as Series[]

    // A third dimension: marks standing off the map. Configured, not drawn, like
    // every gate here: a tilt above zero (including `'auto'` resolving to 35
    // because a pixel series has height), a pixel series with height on a
    // globe, or spikes asked to stand radially off one. Never on what is in
    // view, or the watermark would come and go as a globe turns. Spikes
    // standing up the screen are free anywhere, the globe included: a point
    // magnitude mark, as a bubble is. A story scene's series count from the
    // first scene on, as for every other gate, so the tilt is asked of the
    // configured series and every scene's together.
    if (this._resolveTilt(meta, allSeries) > 0) use('elevation')
    const drawn = this._drawnProjection(meta)
    const globe = isGlobe(typeof drawn === 'string' ? drawn : (drawn?.name ?? ''))

    for (const series of allSeries) {
      if (!series || typeof series !== 'object') continue
      const type = series.type ?? config.chart.type ?? 'choropleth'
      const standsOffGlobe =
        globe &&
        series.visible !== false &&
        ((type === 'pixel' && !!heightOptionsOf(series as never)) ||
          (type === 'spike' && (series as { direction?: string }).direction === 'radial'))
      if (standsOffGlobe && !used.includes('elevation')) use('elevation')
      if (type === 'arc' || type === 'line') use('routes')
      // A `cluster` object present at all means clustering is on, so only an
      // explicit `enabled: false` opts out.
      if ('cluster' in series && series.cluster && series.cluster.enabled !== false) {
        use('clustering')
      }
      // Priced with clustering, not with the free point series: both summarise
      // points into an aggregate the reader cannot get back to the originals from.
      if (type === 'hexbin') use('hexbin')
      // Priced with the grid layouts: both draw the geography as something
      // other than its own outline.
      if (type === 'pixel') use('pixelMap')
      // Configured counts as used: the reader can drill whether or not they have
      // clicked yet, exactly as with a link group.
      if ('drilldown' in series && series.drilldown) use('drilldown')
      // Gated per kind rather than as one "fill" feature, because they are priced
      // apart: patterns are a legibility and print concern, imagery is a different
      // product (flags, satellite, portraits) with its own support surface.
      if ('fill' in series && series.fill) {
        if (series.fill.pattern) use('patternFill')
        if (series.fill.image) use('imageFill')
      }
    }
    return used
  }

  /**
   * Mark a premium feature as in use. Basic maps never call this, which is how the
   * free tier stays watermark-free.
   *
   * The parameter is the `PremiumFeature` union rather than a string, so a typo at
   * a call site is a compile error. It used to be a string checked against the set
   * at runtime, which silently made the feature free.
   */
  private _requirePremium(feature: PremiumFeature): boolean {
    this._premiumUsed.add(feature)
    const licensed = planAtLeast(MAPS_PREMIUM_PLAN)
    if (!licensed && this._isDebug()) {
      console.warn(
        `ApexMaps: "${feature}" is a licensed feature. It works for evaluation, with a watermark. ` +
          'Call ApexMaps.setLicense(key) to remove it.',
      )
    }
    this._evaluateLicense()
    return licensed
  }

  private _evaluateLicense(): void {
    if (!hasDom()) return
    // A destroyed map is never watermarked. `Watermark.remove` also TRACKS the
    // container for later reconciliation, so without this a late call would
    // re-register a container that no longer holds a map, and the next licence
    // verdict would paint a watermark into it.
    if (this._destroyed) return

    // The watermark is the trial state for premium capability, not a tax on the
    // free tier: with no premium feature in use it is never added.
    if (!this._usesPremium()) {
      // Untracked, not merely erased. Reconciliation inside apex-commons is
      // licence-driven (paint every tracked container whenever the licence is
      // invalid) while this policy is usage-driven, and `Watermark.remove`
      // tracks. A tracked free map is therefore repainted the moment a key's
      // asynchronous verdict flips to invalid: a watermark on a map that uses
      // nothing premium, and on every other plain map on the page alongside the
      // one premium map that deserved it.
      Watermark.remove(this.element)
      Watermark.untrack(this.element)
      return
    }

    // Plan, never bare validity: a Pro or a free Community key is valid but
    // does not include the premium features. The same `requires` goes to
    // `Watermark`, so the re-check after signature verification agrees.
    const options = { requires: MAPS_PREMIUM_PLAN }
    if (this._premiumMarkShows()) {
      Watermark.add(this.element, options)
    } else {
      // Left tracked on purpose. Signature verification is asynchronous, so this
      // verdict may be provisional, and the correction has to be able to come
      // back and mark this map.
      Watermark.remove(this.element, options)
    }
  }

  /** Whether this map uses any premium feature, by option or by API call. */
  private _usesPremium(): boolean {
    return this._premiumUsed.size > 0 || this._premiumInvoked.size > 0
  }

  /**
   * Whether this map shows the premium trial watermark: the one decision
   * `_evaluateLicense` paints, and the one the keyless notice (and, from 2.0, the
   * badge) defers to, so the page never carries two marks for one map.
   *
   * A predicate rather than a DOM read: the watermark reconcile runs from a
   * `LicenseManager.onChange` listener whose order against any other is not
   * ours, so the DOM can lag the key by one listener.
   */
  private _premiumMarkShows(): boolean {
    return !this._destroyed && hasDom() && this._usesPremium() && !planAtLeast(MAPS_PREMIUM_PLAN)
  }

  /**
   * `_premiumMarkShows`, or about to: also true for a map whose geometry is
   * still loading when its options already put a premium feature in use, since
   * the watermark lands the moment the geometry does. Only the keyless notice
   * reads this; painting stays on `_premiumMarkShows`, which waits for the draw.
   */
  private _premiumMarkDue(): boolean {
    if (this._premiumMarkShows()) return true
    if (!this._geometryPending || this._destroyed || !hasDom()) return false
    if (planAtLeast(MAPS_PREMIUM_PLAN)) return false
    return this._premiumInvoked.size > 0 || this._configPremium(this._pendingMeta()).length > 0
  }

  /**
   * The provenance the pending geometry will have, as far as it is known
   * without loading it: a registered id (a layout id included) carries its
   * meta in the registry, so a grid layout is recognised before it draws.
   */
  private _pendingMeta(): MapMeta | undefined {
    try {
      const source = this._mapSource()
      return typeof source === 'string' ? mapMeta(source) : undefined
    } catch {
      return undefined
    }
  }

  /**
   * The family's one console line for a keyless production page (apex-commons
   * `noticeKeyless`). Called on every render; commons logs at most once per page,
   * across products and bundle copies, 2 s after the first call, and only if the
   * page is still keyless then. Visual output is unchanged.
   *
   * `resolveKey`: ApexMaps has no per-instance key, only the page key
   * `ApexMaps.setLicense` stores in `LicenseManager`, which commons reads itself;
   * it is passed so a future per-map key has one place to join.
   *
   * `trialWatermark`: true while ANY live map on the page shows the premium
   * watermark. The page's first render owns the 2 s check, and that map may be
   * a free one (or one React StrictMode has already destroyed) while another map
   * carries the watermark, which already says what the line would say. A
   * premium map still loading its geometry counts too (`_premiumMarkDue`), or a
   * slow URL would let the line out just before that map's watermark lands.
   */
  private _noticeKeyless(): void {
    noticeKeyless(RELEASE, {
      resolveKey: () => LicenseManager.getKey(),
      trialWatermark: () =>
        GLOBAL.instances.some((entry) => entry.instance?._premiumMarkDue?.() === true),
    })
  }

  /**
   * Publish state options that CSS applies, rather than writing them per mark.
   * Muting 3,000 features is then a class toggle each instead of 3,000 style writes.
   */
  private _applyStateVars(): void {
    this.element.style.setProperty(
      '--apexmaps-muted-opacity',
      String(this.config.states.muted?.opacity ?? 0.25),
    )
  }

  // --- animation --------------------------------------------------------------

  /**
   * Publish `chart.animations` as the CSS variables the transitions read.
   *
   * The transitions themselves live in the stylesheet, permanently armed on the
   * value-carrying properties (fill, r, stroke-width) and never on the
   * camera-driven ones, so a data update tweens while a pan stays a single
   * transform write per frame. What the engine decides per draw is only the
   * duration: zero when animations are off, when the reader prefers reduced
   * motion, or (geometry first, then everything) when the mark count outgrows
   * the motion budget, because dropped frames read as a bug while a simpler
   * transition just reads as restraint.
   */
  private _applyMotionVars(): void {
    const anim = this.config.chart.animations ?? {}
    const speed = anim.enabled === false ? 0 : resolveSpeed(anim.speed)
    const budget = motionBudget(this._markCount())
    const geometry = budget.animate && budget.properties === 'all' ? speed : 0
    this.element.style.setProperty('--apexmaps-anim', `${this._markAnimationMs()}ms`)
    this.element.style.setProperty('--apexmaps-anim-geom', `${geometry}ms`)
  }

  /**
   * The duration a mark's cheap properties (fill, stroke) will actually
   * transition for, in ms, which is what `--apexmaps-anim` is set to.
   *
   * Read as well as written, because an effect built out of those transitions has
   * to know whether they are going to run at all: at zero the level reveal would
   * be a single frame of flat colour rather than a ripple, so it declines instead.
   */
  private _markAnimationMs(): number {
    const anim = this.config.chart.animations ?? {}
    const speed = anim.enabled === false ? 0 : resolveSpeed(anim.speed)
    return motionBudget(this._markCount()).animate ? speed : 0
  }

  /**
   * The region set a map is a picture of.
   *
   * A boundary pack is its own id; a layout is the pack it is a layout *of*. Two
   * maps that agree here are two representations of the same regions, keyed the
   * same way, which is the entire precondition for a morph: without it there are
   * no pairs of shapes to interpolate between.
   */
  private _regionSetId(): string | undefined {
    const id =
      (this.mapMeta?.layout as { of?: string } | undefined)?.of ?? this.mapId ?? this._inlineSetId()
    if (!id) return undefined
    // Canonical, because `resolveMap` hands back the id it was *asked* for.
    // `geo: { map: 'us' }` resolves to "us" while the layout it toggles with
    // names its pack as "us/states@10m", and comparing those two says the reader
    // changed to a different region set when they changed representation.
    return geoPack(id)?.id ?? id
  }

  /**
   * Which geography's pixels the map on screen is drawn on, or null when it is
   * not drawn on a flat geography's pixels at all (a globe, a hex grid, the
   * circles of a globe). The boundaries and their Dorling circles agree here,
   * which is what lets a toggle between them keep the camera.
   */
  private _drawnPixels(): string | null {
    if (this._drawsDorling()) {
      const { seeding } = this._dorling as DorlingState
      return seeding.fromGlobe ? null : seeding.seedKey
    }
    if (this.mapMeta?.layout || !this.geo || this.viewport.isGlobeView) return null
    return this._seedKey(this.viewport, this._regionSetId())
  }

  /** The region set token for inline geometry in `geo.map`; see `INLINE_SETS`. */
  private _inlineSetId(): string | undefined {
    const map = this.config.geo?.map
    if (!map || typeof map !== 'object') return undefined
    let token = INLINE_SETS.get(map)
    if (!token) {
      token = `inline:${++inlineSets}`
      INLINE_SETS.set(map, token)
    }
    return token
  }

  /**
   * The shapes on screen, then any morph in flight stopped.
   *
   * In that order: stopping a morph lands every region on its target, so
   * capturing afterwards would start the next morph from where the last one
   * was heading rather than from what the reader can see, a snap and then a
   * flight back.
   */
  private _landMorph(): Map<string, string> | null {
    const shapes = this._captureShapes()
    this._morph?.destroy()
    this._morph = null
    return shapes
  }

  /** Every drawn region's path as it stands, by the key it joins on. */
  private _captureShapes(): Map<string, string> | null {
    if (!this.renderer) return null
    const shapes = new Map<string, string>()
    for (const [key, el] of this.renderer.featureMarks()) {
      const d = el.getAttribute('d')
      if (d) shapes.set(key, d)
    }
    return shapes.size ? shapes : null
  }

  /**
   * Walk each region from the shape it had to the shape it has.
   *
   * Runs after the draw, on purpose: the marks are already carrying their target
   * shapes, so the morph interpolates towards what the renderer itself produced
   * and finishes by handing back exactly that string. A region present in only
   * one of the two representations has no pair and is left to appear or go the
   * way it always did.
   */
  private _startMorph(from: Map<string, string>): void {
    const duration = this._morphMs()
    if (duration <= 0 || !this.renderer) return

    const pairs: MorphPair[] = []
    for (const [key, el] of this.renderer.featureMarks()) {
      const start = from.get(key)
      const end = el.getAttribute('d')
      if (start && end && start !== end) pairs.push({ el, from: start, to: end })
    }

    // Labels and annotations are anchored to positions in the geometry that has
    // already arrived, so during the flight they sit where the shapes are going
    // rather than where the shapes are: "Washington" floating over a hexagon two
    // cells from the one it belongs to. They also change *text* across a layout
    // toggle, because a cell is labelled by its key and a state by its name. So
    // the overlay is taken out for the duration and faded back at the end, which
    // the stylesheet does off one class.
    this.element.classList.add('apexmaps--morphing')
    this._morph = LayoutMorph.run({
      pairs,
      duration,
      onDone: () => {
        this.element.classList.remove('apexmaps--morphing')
        this._morph = null
      },
    })
    if (!this._morph) this.element.classList.remove('apexmaps--morphing')
  }

  /**
   * Return the camera to the fit, the view the projection was framed for.
   *
   * The same identity camera `resetView` lands on, but not `resetView` itself:
   * that one also turns a spun globe back and flies on its own clock, while a
   * layout change has just built a new viewport (so any rotation is already the
   * new view's own) and needs the camera to keep pace with the morph.
   *
   * @param duration Ease over this many ms, the length of the morph running
   *   alongside, so the shapes and the frame land together. The captured shapes
   *   were on screen under the old camera, and jumping it before they start to
   *   move would show the whole map for a frame before the morph had begun.
   *   Zero jumps, and so does `easeTo` under reduced motion.
   */
  private _resetCameraToFit(duration: number): void {
    const camera = this.camera
    if (!camera) return
    camera.stop()
    const { k, x, y } = this.viewport.camera
    if (k === 1 && x === 0 && y === 0) return
    const fit = { k: 1, x: 0, y: 0 }
    if (duration > 0) void camera.easeTo({ ...fit, duration, ease: 'cubicInOut' })
    else camera.jumpTo(fit)
  }

  /**
   * Turn the sphere to face what is about to be fitted, when the caller left
   * the rotation to the map.
   *
   * An azimuthal projection shows a hemisphere (less, on a gnomonic) round its
   * centre, which defaults to 0°, 0°. Japan, Australia and the United States are
   * behind that limb, so fitting them there fitted nothing at all: a NaN scale,
   * a blank map, and no later rotation able to recover it. Facing the data is
   * also simply the better view of it, the least distorted one. Only for a
   * target that fits in a hemisphere's width: one that runs most of the way
   * round has no single place to face, and keeps the projection's own rotation.
   *
   * A flat map turns only for a `geo.view.fit` box across the antimeridian,
   * which is the caller asking for a Pacific view in so many words. Anything
   * else keeps the rotation the projection has, and tiles forbid a turn at all.
   */
  private _turnToward(
    target: unknown,
    projection: ProjectionName | ProjectionSpec,
    fit: unknown,
  ): void {
    if (typeof projection === 'object' && projection?.rotate != null) return
    const vp = this.viewport
    if (vp.supportsRecentre()) {
      const [[west], [east]] = Viewport.bounds(target)
      const span = east >= west ? east - west : east - west + 360
      if (!(span < 180)) return
      const centre = Viewport.centroid(target)
      if (!centre.every(Number.isFinite)) return
      vp.setRotation(vp.rotationFor(centre))
    } else if (
      Array.isArray(fit) &&
      fit[0] > fit[2] &&
      vp.rotatable &&
      !this.config.geo.tiles?.url
    ) {
      const middle = (fit[0] + fit[2] + 360) / 2
      vp.setRotation([-middle, vp.rotation[1], vp.rotation[2]])
    } else {
      return
    }
    this._initialRotation = vp.rotation
  }

  /**
   * How long a layout morph runs, in ms.
   *
   * Twice a fill change, and deliberately so: a colour swap only has to be
   * noticed, while this has to be *followed*, region by region, or it teaches the
   * reader nothing about which cell is which place.
   *
   * Zero when the marks are not animating at all, and zero above the full motion
   * budget rather than degraded. Every other transition here has a cheap version
   * to fall back to; this one is vertex work every frame and has none, so past
   * the budget the honest answer is to swap.
   */
  private _morphMs(): number {
    if (this._markAnimationMs() <= 0) return 0
    if (motionBudget(this._markCount()).properties !== 'all') return 0
    return resolveSpeed(this.config.chart.animations?.speed) * 2
  }

  /**
   * Whether a flow's beads travel, or are painted spaced along the route and left
   * there.
   *
   * Counted per series rather than over the whole map, because the cost is the
   * routes being repainted and a choropleth underneath them contributes nothing to
   * it. `motionBudget` is reused for the decision so that `prefers-reduced-motion`
   * still answers first, at whatever the route count happens to be.
   */
  private _flowTravels(routes: number): boolean {
    const anim = this.config.chart.animations ?? {}
    if (anim.enabled === false) return false
    return motionBudget(routes, { fullBudget: FLOW_BUDGET, reducedBudget: FLOW_BUDGET }).animate
  }

  /** Marks this draw will produce, for the motion budget. */
  private _markCount(): number {
    let count = 0
    for (const series of this.renderTargets) {
      count +=
        series.kind === 'features'
          ? (this.geo?.features.length ?? 0)
          : ((series as ItemSeries).items?.length ?? 0)
    }
    return count
  }

  /**
   * Fade the mark layers in on first paint, when configured.
   *
   * Only ever called from `render()`: a drilldown or an options update is a
   * continuation of something already on screen, and replaying an entrance
   * there would present old acquaintances as arrivals.
   */
  private _entrance(): void {
    const anim = this.config.chart.animations ?? {}
    if (anim.enabled === false || anim.entrance !== true) return
    const speed = resolveSpeed(anim.speed)
    if (speed <= 0 || !motionBudget(this._markCount()).animate) return
    // A map with columns makes its entrance by growing them, which says what
    // the height is as it arrives; a fade on top would only blur the rise.
    if (this._growColumns(speed)) return

    const play = () => {
      this.element.classList.add('apexmaps--enter')
      this._enterTimer = setTimeout(() => {
        this._enterTimer = null
        // Removed once played so the class cannot re-trigger on a later
        // stylesheet or class-list mutation.
        this.element.classList.remove('apexmaps--enter')
      }, speed + 80)
    }
    const opening = this.story?.opening
    if (!opening) {
      play()
      return
    }

    // A story opens on a scene, which may have a level to load first. The
    // marks stay hidden until it lands and then fade in, so the reader sees the
    // scene arrive rather than the map it starts from, but never for longer
    // than the cap: a slow level is no reason to show nothing.
    this.element.classList.add('apexmaps--story-hold')
    let released = false
    const release = () => {
      if (released || this._destroyed) return
      released = true
      if (this._enterTimer !== null) clearTimeout(this._enterTimer)
      this._enterTimer = null
      this.element.classList.remove('apexmaps--story-hold')
      play()
    }
    this._enterTimer = setTimeout(release, STORY_ENTRANCE_HOLD)
    void opening.then(release)
  }

  /**
   * The map's own strings, `locale` over the English defaults.
   *
   * Resolved from the live config on every read, so `updateOptions` and a
   * responsive rule reach them, and memoised on the options object because a
   * tooltip asks on every hover.
   */
  private get _text(): ResolvedLocale {
    const locale = this.config?.locale
    if (!this._textCache || this._textCache.from !== locale) {
      this._textCache = { from: locale, text: resolveLocale(locale) }
    }
    return this._textCache.text
  }

  private _textCache: { from: unknown; text: ResolvedLocale } | null = null

  private _isDark(): boolean {
    return this._currentTheme().dark
  }

  /**
   * The theme as last read, read again only when the theme options changed
   * since (a responsive rule can switch the mode), so a data update re-reads no
   * tokens. `render` and `updateOptions` always read them afresh.
   */
  private _currentTheme(): MapTheme {
    const key = JSON.stringify(this.config.theme ?? {})
    return this._theme && this._themeKey === key ? this._theme : this._resolveTheme()
  }

  /**
   * Read the theme for this render: the mode and the colours painted from JS,
   * each through its token chain (see `core/Theme`).
   */
  private _resolveTheme(): MapTheme {
    this._themeKey = JSON.stringify(this.config.theme ?? {})
    if (this.config.theme?.mode === 'auto') {
      this._os ??= new OSThemeWatcher({ onChange: () => this._onSchemeChange() })
    } else if (this._os) {
      this._os.dispose()
      this._os = null
    }
    this._theme = resolveTheme({
      element: this.element,
      theme: this.config.theme,
      osDark: () => this._os?.state.mode === 'dark',
    })
    return this._theme
  }

  /**
   * Resolve the theme and apply what the stylesheet cannot decide alone: the
   * mode class, the token switch and the font.
   */
  private _applyTheme(): void {
    const theme = this._resolveTheme()
    this.element.classList.toggle('apexmaps--dark', theme.dark)
    this.element.classList.toggle('apexmaps--untokened', this.config.theme?.tokens === false)
    this.element.classList.toggle('apexmaps--design-system', theme.designSystem)
    this._writeThemeVars(theme.vars)

    // `chart.fontFamily` when the page passed it ('inherit' included), else the
    // family font token. Written on the container, which everything inherits.
    const own = this._passed(['chart', 'fontFamily'])
    const passed = this.config.chart.fontFamily
    const font = own ? (passed !== 'inherit' ? passed : '') : (theme.font ?? '')
    const style = this.element.style
    if (font) {
      style.fontFamily = font
      this._themeFont = style.fontFamily
    } else if (this._themeFont !== null) {
      if (style.fontFamily === this._themeFont) style.removeProperty('font-family')
      this._themeFont = null
    }
  }

  /**
   * The design system's steps for the stylesheet, as custom properties on the
   * container. Only ever names this map wrote, so a page's own inline tokens
   * are never touched.
   */
  private _writeThemeVars(vars: Record<string, string>): void {
    const style = this.element.style
    for (const name of this._themeVars) if (!(name in vars)) style.removeProperty(name)
    for (const [name, value] of Object.entries(vars)) style.setProperty(name, value)
    this._themeVars = Object.keys(vars)
  }

  /** The OS switched scheme: re-theme a map in `'auto'` mode. */
  private _onSchemeChange(): void {
    if (this._destroyed || !this.rendered || this.config.theme?.mode !== 'auto') return
    void this.updateOptions({})
  }

  /** Whether the page itself passed a value at `path`; see `passedOption`. */
  private _passed(path: readonly (string | number)[]): boolean {
    // Before the first measure the config has no responsive rule applied, and
    // no width matches none. Otherwise the width the rules were matched at, so
    // this answers for the same rules the config holds.
    const width = this._matchedWidth
    // Series a scene draws were passed by the scene, and stand in for the
    // page's whole, so that is where a series option is looked for.
    const scene = this._sceneOverlay?.series
    if (scene && path[0] === 'series') return passedOption({ series: scene }, Infinity, path)
    return passedOption(this.userOptions, width > 0 ? width : Infinity, path)
  }

  /** The selected outline: `states.active.stroke` when the page set it, else the theme's. */
  private _selectedStroke(): string {
    const set = this.config.states?.active?.stroke
    if (set && this._passed(['states', 'active', 'stroke'])) return set
    return this._theme?.selected ?? set ?? THEME_DEFAULTS.light.selected
  }

  /**
   * A series as built, with its default outline in the theme's colour (or in
   * `outline`, for the basemap drawn from it). A colour the page set, or a type
   * whose default is not the outline, stays as it is.
   */
  private _themedSeries<T extends Series>(
    cfg: T,
    index: number,
    outline = this._theme?.outline,
  ): T {
    const stroke = (cfg as { stroke?: StrokeOptions }).stroke
    if (!stroke || !outline || stroke.color !== THEME_DEFAULTS.light.outline) return cfg
    if (outline === stroke.color || this._passed(['series', index, 'stroke', 'color'])) return cfg
    return { ...cfg, stroke: { ...stroke, color: outline } }
  }

  /** Tear down: listeners, observers, animation frames, DOM. */
  override destroy(): void {
    this._destroyed = true
    this._releaseCss?.()
    this._releaseCss = null
    for (const release of this._moduleCss.values()) release()
    this._moduleCss.clear()
    this._os?.dispose()
    this._os = null
    if (this._themeFont !== null && this.element.style.fontFamily === this._themeFont) {
      this.element.style.removeProperty('font-family')
    }
    this._themeFont = null
    this._writeThemeVars({})
    if (this._renderRaf !== null) cancelAnimationFrame(this._renderRaf)
    if (this._resizeRaf !== null) cancelAnimationFrame(this._resizeRaf)
    if (this._rotateRaf !== null) cancelAnimationFrame(this._rotateRaf)
    if (this._enterTimer !== null) clearTimeout(this._enterTimer)
    // First, so no scene continuation wakes to touch what is torn down below,
    // and every promise a caller holds resolves false. The drivers go with it:
    // every observer, listener and timer they hold. The URL stays as it is.
    this._detachStoryDrivers()
    this.story?.destroy()
    this.story = null
    this._stopColumns()
    this.camera?.stop()
    // Before `detach`, which stops it too: a glide holds a frame callback that
    // would otherwise redraw a map that no longer exists.
    this.globe?.stop()
    this.zoomPan?.detach()
    this._resizeObserver?.disconnect()
    if (this._onWindowResize) window.removeEventListener('resize', this._onWindowResize)
    this._onWindowResize = null
    this.element.removeEventListener('keydown', this._onKeyDown, true)
    for (const type of TOUCH_EVENTS) this.plot?.removeEventListener(type, this._onTouchPointer)

    for (const layer of [this.renderer?.marksLayer, this.renderer?.symbolLayer]) {
      if (!layer) continue
      layer.removeEventListener('pointerover', this._onMarkPointerOver)
      layer.removeEventListener('pointermove', this._onMarkPointerMove)
      layer.removeEventListener('pointerout', this._onMarkPointerOut)
      layer.removeEventListener('click', this._onMarkClick)
    }
    if (this.renderer?.root) {
      this.renderer.root.removeEventListener('pointermove', this._onSurfacePointerMove)
      this.renderer.root.removeEventListener('pointerleave', this._onSurfacePointerLeave)
      this.renderer.root.removeEventListener('click', this._onSurfaceClick, true)
    }

    // Also clears the timer a copy left fading is held by. Whatever level change
    // is on its way wakes to `_destroyed` and stops; a climb's owed event is
    // dropped rather than handed to listeners of a destroyed map.
    this._releaseLevel()
    this._pendingClimb = null
    this._levelInFlight = null
    this._pathRun = null
    this._layoutRun = null
    // The reveal outlives the call that started it, so unlike the copy it can
    // still be holding marks at a borrowed colour when the map is torn down.
    this._reveal?.destroy()
    this._reveal = null
    // Same reason as the reveal: a morph holds a frame and outlives the call that
    // started it, so it can still be mid-flight when the map is torn down.
    this._morph?.destroy()
    this._morph = null
    this._dorling = null
    this.labels?.destroy()
    this.annotations?.destroy()
    this.legend?.destroy()
    this.tooltip?.destroy()
    this.breadcrumb?.destroy()
    this.zoomControls?.destroy()
    this.a11y?.destroy()
    this.tiles?.destroy()
    this.tiles = null
    this.renderer?.destroy()
    remove(this._attribution)
    remove(this.plot)

    this.element.classList.remove(
      'apexmaps',
      'apexmaps--dark',
      'apexmaps--untokened',
      'apexmaps--design-system',
      'apexmaps--enter',
      'apexmaps--story-hold',
      'apexmaps--tiles',
      'apexmaps--legend-top',
      'apexmaps--legend-bottom',
      'apexmaps--legend-left',
      'apexmaps--legend-right',
      'apexmaps--fluid-width',
    )
    this.element.style.removeProperty('--apexmaps-legend-width')
    // `remove` also TRACKS the container, because signature verification is
    // asynchronous and a container that looked licensed at render time may need
    // correcting a microtask later. That is right while a map is alive and wrong
    // the moment it is not: without the untrack, a later licence change repaints
    // a watermark into a container that no longer holds a map, and holds the
    // element for as long as it stays in the document.
    Watermark.remove(this.element)
    Watermark.untrack(this.element)

    const i = GLOBAL.instances.findIndex((entry) => entry.id === this.getInstanceId())
    if (i !== -1) GLOBAL.instances.splice(i, 1)

    this._listeners = {}
    this.series = []
    this.renderTargets = []
    this.geo = null
    this.rendered = false
    super.destroy()
  }

  // --- statics --------------------------------------------------------------

  /**
   * Set the global licence key. Shared across the whole ApexCharts family, so one
   * customer key works everywhere.
   */
  static setLicense(key: string): typeof ApexMaps {
    LicenseManager.setLicense(key)
    for (const entry of GLOBAL.instances) entry.instance?._evaluateLicense?.()
    return ApexMaps
  }

  /**
   * Register opt-in modules: `ApexMaps.use(story)`, `ApexMaps.use(story, elevation)`.
   * Maps created after this call use them; a map rendered earlier picks them up
   * on its next `updateOptions()`. Registering the same module twice does nothing.
   */
  static use(...modules: ApexMapsModule<ModuleName, any, any>[]): typeof ApexMaps {
    for (const module of modules) {
      if (isModule(module)) installModule(module)
      else
        console.warn(
          "ApexMaps.use: expected a module such as `story` from 'apexmaps/story' or " +
            "`elevation` from 'apexmaps/elevation'; ignored.",
        )
    }
    return ApexMaps
  }

  static registerMap(
    id: string,
    geometry: GeoInput | (() => Promise<GeoInput>),
    meta?: MapMeta,
  ): typeof ApexMaps {
    registerMap(id, geometry, meta)
    return ApexMaps
  }

  /**
   * Register a grid layout: one equal cell per region, at a hand-authored
   * position.
   *
   * ```js
   * ApexMaps.registerLayout('nl/provinces@hex', {
   *   keyField: 'code',
   *   cells: { 'NL-GR': [4, 0], 'NL-FR': [3, 1], 'NL-DR': [4, 1] },
   *   names: { 'NL-GR': 'Groningen' },
   * })
   *
   * // geo: { map: 'nl/provinces@hex' }
   * ```
   *
   * `cells` is `key -> [col, row]` with row 0 north and col 0 west, keyed by
   * whatever geometry field the boundary pack joins on, so one dataset works
   * against either representation. Curating the table is the whole job: there is
   * no canonical layout for any country, and a good one is a judgement about
   * which real adjacencies matter most. `npm run check:layout` scores one
   * against real centroids and borders.
   *
   * Registering is free. *Rendering* a grid layout is a licensed feature, your
   * own table included: works without a key for evaluation, with a watermark.
   */
  static registerLayout(id: string, layout: LayoutPack, meta?: MapMeta): typeof ApexMaps {
    registerLayout(id, layout, meta)
    return ApexMaps
  }

  /**
   * Register a projection factory under a name.
   *
   * Registering is free, and so is every built-in projection. Rendering a map
   * *with* a projection registered here is a licensed feature: works without a
   * key for evaluation, with a watermark. Re-registering a built-in name over the
   * built-in stays free, since the gate is by name.
   */
  static registerProjection(name: string, factory: ProjectionFactory): typeof ApexMaps {
    registerProjection(name, factory)
    return ApexMaps
  }

  static registerPalette(name: string, palette: Palette): typeof ApexMaps {
    registerPalette(name, palette)
    return ApexMaps
  }

  /**
   * Point the geometry catalogue at a copy of the dataset: a base URL, or a
   * loader function for bundler and air-gapped use.
   */
  static setGeoSource(source: string | GeoFetcher): typeof ApexMaps {
    setGeoSource(source)
    return ApexMaps
  }

  static listMaps(): string[] {
    return listMaps()
  }

  /**
   * The built-in catalogue with provenance, for a picker UI or a docs table.
   * Excludes anything registered by hand through `registerMap()`.
   */
  static catalogue(): GeoPack[] {
    return geoPacks()
  }

  /**
   * Provenance for a registered map: source, licence, vintage, boundary policy,
   * recommended join key.
   */
  static mapMeta(id: string): MapMeta | undefined {
    return mapMeta(id)
  }

  static listProjections(): string[] {
    return listProjections()
  }

  /**
   * Registered palette names, including any added through `registerPalette()`.
   *
   * The counterpart of `listMaps()` and `listProjections()`: without it a palette
   * picker or a docs table has to hard-code the list and go stale.
   */
  static listPalettes(): string[] {
    return listPalettes()
  }

  /**
   * A palette's anchor stops and family. The class colours a map actually draws
   * are these stops sampled in OkLab to the class count, so a swatch built from
   * `stops` shows the ramp, not the classes.
   */
  static palette(name: string): Palette | undefined {
    return getPalette(name)
  }

  static getInstance(id: string): ApexMaps | undefined {
    return GLOBAL.instances.find((entry) => entry.id === id)?.instance
  }

  static get version(): string {
    return VERSION
  }
}

/**
 * Stops for a legend bar, whatever the classification.
 *
 * Classed scales get one too: `legend.style: 'gradient'` used to fall silently
 * back to swatches for them, and a bar of hard bands is a legitimate way to show
 * classes, particularly when a hover marker is going to ride along it. Ordinal
 * scales get none, because a bar implies an order categories do not have.
 */
/** What a series' legend classes stand for, as `_restoreLegendMutes` needs it. */
interface LegendClasses {
  type: AnySeries['type']
  /** The category of each class, when the classes are categories; else null. */
  categories: readonly string[] | null
}

/**
 * Read off the scale the legend is drawn from: a feature series' `scale`, or
 * the `colorScale` of a point or path series. A marker's `colorBy` scale is
 * ordinal, so it answers here like any other categorical scale.
 */
function legendClassesOf(series: AnySeries): LegendClasses {
  const { colorScale, scale } = series as { colorScale?: Scale | null; scale?: Scale }
  const source = colorScale ?? scale
  return {
    type: series.type,
    categories: source?.isOrdinal ? [...source.categories] : null,
  }
}

function reservedLegendWidth(legend: LegendOptions | undefined): number {
  if (!legend || legend.show === false) return 0
  if (legend.position !== 'left' && legend.position !== 'right') return 0
  return Math.max(60, legend.width ?? DEFAULT_LEGEND_WIDTH)
}

function legendGradient(scale: Scale): { offset: number; color: string }[] | undefined {
  if (scale.isOrdinal) return undefined
  return scale.continuous ? scale.gradientStops() : scale.classStops()
}

/**
 * A series' drilldown config, if it has a usable one.
 *
 * Read off the config rather than the class, because the basemap pseudo-series is
 * also a feature series and a caller can configure a drilldown on a map with no
 * data at all.
 */
function drilldownOf(series: AnySeries): DrilldownOptions | null {
  if (series.kind !== 'features') return null
  const options = (series.config as { drilldown?: DrilldownOptions }).drilldown
  return options && options.map ? options : null
}

function resolveLabelText({
  feature,
  field,
  value,
  formatter,
}: {
  feature: NormalizedFeature
  field?: DataLabelOptions['field']
  value: number | null
  formatter?: (context: { value: number | null; name?: string; key?: string }) => string
}): string {
  if (typeof formatter === 'function') {
    const out = formatter({ value, name: feature.name, key: feature.key })
    return out == null ? '' : String(out)
  }
  if (typeof field === 'function') {
    const out = field(feature)
    return out == null ? '' : String(out)
  }
  if (typeof field === 'string') {
    const out = feature.properties?.[field] ?? (field === 'value' ? value : undefined)
    return out == null ? '' : String(out)
  }
  return feature.name ?? ''
}

/**
 * `[west, south, east, north]` to a closed polygon, for `geo.view.fit`.
 *
 * The ring winds **clockwise** in lon/lat, which for `d3-geo` means "the inside is
 * this box". Wind it the other way, the intuitive left-to-right reading order, and
 * d3 fits the entire sphere *minus* the box: ask for Europe and get the world with
 * Europe as a hole. This is the same winding convention that governs ingested
 * geometry (see `geo/GeoData`), and it has now cost this project four mistakes, so
 * the order below is load-bearing and covered by a test.
 */
function bboxToPolygon([west, south, east, north]: [number, number, number, number]) {
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        [west, south] as LonLat,
        [west, north] as LonLat,
        [east, north] as LonLat,
        [east, south] as LonLat,
        [west, south] as LonLat,
      ],
    ],
  }
}

/** `[lambda, phi]` or `[lambda, phi, gamma]` as a full rotation, or null if malformed. */
function rotationOf(value: unknown): Rotation | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3) return null
  const rotation: Rotation = [value[0], value[1], value[2] ?? 0]
  return rotation.every((a) => typeof a === 'number' && Number.isFinite(a)) ? rotation : null
}

function isLonLatPair(value: unknown): value is LonLat {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
}

/** Rotations equal to within a hundredth of a degree, which is invisible. */
function sameRotation(a: Rotation, b: Rotation): boolean {
  return a.every((angle, i) => Math.abs(angle - b[i]) < 0.01)
}

/** `padding` with `extra` pixels more on every side. */
function growPadding(padding: Padding, extra: number): Padding {
  if (typeof padding === 'number') return padding + extra
  return {
    top: (padding.top ?? 0) + extra,
    right: (padding.right ?? 0) + extra,
    bottom: (padding.bottom ?? 0) + extra,
    left: (padding.left ?? 0) + extra,
  }
}

/** Squared distance between two points. */
function distance2(a: WorldPoint, b: WorldPoint): number {
  const dx = a[0] - b[0]
  const dy = a[1] - b[1]
  return dx * dx + dy * dy
}

/** Squared distance from `p` to the segment from `a` to `b`. */
function segmentDistance2(p: WorldPoint, a: WorldPoint, b: WorldPoint): number {
  const vx = b[0] - a[0]
  const vy = b[1] - a[1]
  const length2 = vx * vx + vy * vy
  if (!(length2 > 0)) return distance2(p, a)
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / length2))
  return distance2(p, [a[0] + t * vx, a[1] + t * vy])
}

/**
 * Two sets of column heights that draw the same, to within a hundredth of a
 * world unit: no tween is worth starting between them. A run in one and not
 * the other differs, unless it is flat.
 */
function sameHeights(a: ColumnHeights, b: ColumnHeights): boolean {
  const flat = (h: Float64Array | undefined) => !h || h.every((e) => !(e > 0))
  for (const [key, to] of b) {
    const from = a.get(key)
    if (!from || from.length !== to.length) {
      if (flat(from) && flat(to)) continue
      return false
    }
    for (let i = 0; i < to.length; i++) if (Math.abs(from[i] - to[i]) > 0.01) return false
  }
  for (const [key, from] of a) if (!b.has(key) && !flat(from)) return false
  return true
}

// Default-only on purpose. This module is the entry for the IIFE and UMD builds,
// where a single default export is what makes `window.ApexMaps` the class itself
// rather than a module namespace object. The named export lives in `index.ts`.
export default ApexMaps
