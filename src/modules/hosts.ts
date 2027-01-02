/**
 * The host and runtime interfaces between the core and its opt-in modules.
 *
 * Types only. A host is what the core hands a module when a map first finds
 * it (`attach(host)`); a runtime is what the module hands back, and the only
 * way the core reaches module code. Module files import these with
 * `import type`, so no core code reaches a module bundle through here. Any
 * incompatible change to an interface in this file bumps `MODULE_CONTRACT`
 * in `modules/contract.ts`.
 */
import type { ApexMapsModule } from './contract'
// Builder 3 repoints this to `../series/kinds`.
import type { AnySeries } from '../ApexMaps'
import type { Story, StoryHost } from '../story/Story'
import type { StoryResolution } from '../story/resolve'
import type {
  ApexMapsEventMap,
  ApexMapsEventName,
  LayoutOption,
  MapSource,
  NormalizedGeo,
  Padding,
  ResolvedOptions,
  Series,
  SpikeSeriesOptions,
} from '../types'
import type { ResolvedLocale, fillTemplate } from '../core/Locale'
import type { html, svg, remove } from '../utils/dom'
import type { Viewport } from '../geo/Viewport'
import type { SvgRenderer } from '../renderers/SvgRenderer'
import type { PixelSeries } from '../series/Pixel'
import type { nominalSpacing, defaultGeoSpacing } from '../series/Pixel'
// Builder 3 repoints this to `../elevation/Spike`.
import type { SpikeSeries } from '../series/Spike'
import type { LegendSection } from '../components/Legend'
import type { Tooltip } from '../components/Tooltip'
import type { createScale, formatNumber } from '../scales/Scale'
import type { createSizeScale } from '../scales/SizeScale'
import type {
  mix,
  parseColor,
  rgbToOklab,
  darken,
  clearColorCache,
  withColorScope,
} from '../scales/Color'
import type { readNumber, readText, coordinatesOf } from '../series/accessors'
import type { RowKeys } from '../series/keys'
import type { rowPositions } from '../series/positions'
import type { projectVisible } from '../geo/Placement'
import type { addToTotals, aggregateOf, emptyTotals } from '../geo/Hexbin'
import type { dotPath, dotTail, nearestCells, rowRatio, latticeFor } from '../geo/PixelGrid'
import type { clusterLevel, levelScale } from '../geo/Cluster'
import type { motionBudget } from '../utils/motion'
import type { resolveEase } from '../utils/easing'
import type { orderFromPoint } from '../renderers/LevelReveal'

// --- story ------------------------------------------------------------------

/** An event the story module's driver sync sees before the page hears it. */
export type StoryEventSink = <K extends ApexMapsEventName>(
  event: K,
  payload: ApexMapsEventMap[K],
) => void

export interface StoryKit {
  /** `utils/dom`, for the controls. */
  html: typeof html
  svg: typeof svg
  remove: typeof remove
}

/** The map as the story module sees it. */
export interface StoryMapHost {
  /** Build the engine host (see `_storyEngineHost`). Called once per Story the runtime creates. */
  engine(onEvent: StoryEventSink): StoryHost
  readonly element: HTMLElement
  /** `this.plot`: the controls' container, and the gate for attaching drivers. */
  plot(): HTMLElement | null
  /** `this.renderer?.root`: the surface PageDown and PageUp answer on. */
  surface(): Element | null
  /** `this._destroyed` */
  destroyed(): boolean
  /** `this.rendered` */
  rendered(): boolean
  /** `this._baseConfig`: the page's own options, responsive rules in, scene overlay out. */
  baseConfig(): ResolvedOptions
  /** The map the page named, not the drilled level. */
  topMap(): MapSource | null | undefined
  /** `this._layoutExists(map, layout)` */
  layoutAvailable(map: string, layout: LayoutOption): boolean
  /** `this._text.story` */
  text(): ResolvedLocale['story']
  /** A driver's warning, pushed to the map's warnings and reported. */
  report(message: string): void
  /** `prefersReducedMotion()` */
  reducedMotion(): boolean
  /** Whether another live map on the page writes the deep-link parameter `param`. */
  deepLinkTaken(param: string): boolean
  /** Marks the level on screen as the story's (see `toSpec`). */
  claimOverlay(): void
  /**
   * Take a removed story's state off the map and draw its own options again:
   * scene text, annotation filter, scene series, scene layout, then the overlay
   * itself unless a story was added again meanwhile. The camera, drill and
   * selection stay.
   */
  clearScenes(): Promise<void>
  readonly kit: StoryKit
}

/** What `updateOptions` and `_relayout` read before they change anything. */
export interface StoryMark {
  /** `story.settled`: the reader was still on the scene as it landed. */
  onScene: boolean
  /** `story.holdsFit()`: the scene on screen frames a feature. */
  holdsFit: boolean
  /** The resolution in force, compared by identity. */
  resolution: StoryResolution | undefined
}

/** The story module as the core sees it, one per map. */
export interface StoryRuntime {
  /** The controller, or null while the options configure no scenes. Backs the `map.story` getter. */
  readonly story: Story | null
  /** Constructor only: build the controller when the options have scenes. */
  create(): void
  /** `_render`, after the draw: build, reconfigure or drop the controller. */
  configure(): void
  /** End of `_render`: attach the drivers and open the story. */
  start(): void
  /** Read before an options change or a resize. */
  mark(): StoryMark
  /** After `updateOptions` landed. */
  sync(mark: StoryMark, reassert: boolean): void
  /** End of `_relayout`. */
  resized(mark: StoryMark): void
  /** Whether the page's scroll drives the story. */
  scrolls(): boolean
  /** PageDown / PageUp. True when handled. */
  key(event: KeyboardEvent): boolean
  /** New locale: retitle the controls. */
  relabel(): void
  /** The resolution's warnings and the drivers'. */
  warnings(): readonly string[]
  /** The opening scene's promise, for the entrance hold; null without a story. */
  opening(): Promise<boolean> | null
  /** `story.deepLink` of the live drivers, or null. */
  deepLinkParam(): string | null
  /** The memoised resolution. Also read by tests. */
  resolution(): StoryResolution
  /** Premium: the story runs (at least one resolved scene). */
  active(): boolean
  /** Premium: some resolved scene draws a layout. */
  sceneLayouts(): boolean
  /** Teardown: drivers (every observer, listener, timer) and the controller. The URL stays. */
  destroy(): void
}

export type StoryModule = ApexMapsModule<'story', StoryMapHost, StoryRuntime>

// --- elevation --------------------------------------------------------------

/** Core functions handed to the elevation module, so its bundle carries none of them. */
export interface ElevationKit {
  // scales
  createScale: typeof createScale
  createSizeScale: typeof createSizeScale
  formatNumber: typeof formatNumber
  // colour
  mix: typeof mix
  parseColor: typeof parseColor
  rgbToOklab: typeof rgbToOklab
  darken: typeof darken
  clearColorCache: typeof clearColorCache
  withColorScope: typeof withColorScope
  // data
  readNumber: typeof readNumber
  readText: typeof readText
  coordinatesOf: typeof coordinatesOf
  RowKeys: typeof RowKeys
  rowPositions: typeof rowPositions
  projectVisible: typeof projectVisible
  addToTotals: typeof addToTotals
  aggregateOf: typeof aggregateOf
  emptyTotals: typeof emptyTotals
  // lattice
  dotPath: typeof dotPath
  dotTail: typeof dotTail
  nearestCells: typeof nearestCells
  rowRatio: typeof rowRatio
  latticeFor: typeof latticeFor
  nominalSpacing: typeof nominalSpacing
  defaultGeoSpacing: typeof defaultGeoSpacing
  clusterLevel: typeof clusterLevel
  levelScale: typeof levelScale
  // motion
  motionBudget: typeof motionBudget
  resolveEase: typeof resolveEase
  orderFromPoint: typeof orderFromPoint
  // dom and text
  html: typeof html
  svg: typeof svg
  remove: typeof remove
  fillTemplate: typeof fillTemplate
  featureTitle: typeof Tooltip.defaultTitle
}

/** The map as the elevation module sees it. */
export interface ElevationHost {
  readonly element: HTMLElement
  readonly viewport: Viewport
  renderer(): SvgRenderer | null
  geo(): NormalizedGeo | null
  /** `this.config` */
  config(): ResolvedOptions
  /** `this.renderTargets` */
  targets(): readonly AnySeries[]
  /** `this.hovered` */
  hovered(): { seriesId: string; markKey: string | number } | null
  /** Restyle the selection after faces or spikes were created. */
  restyleSelection(): void
  /** `this._markAnimationMs()` */
  markAnimationMs(): number
  /** `this._markCount()` */
  markCount(): number
  /** `this._text` (heightLegend, spikeLegend) */
  text(): ResolvedLocale
  readonly kit: ElevationKit
}

export interface SpikeSeriesArgs {
  config: SpikeSeriesOptions
  geo: NormalizedGeo
  index: number
  viewport: Viewport
  palette: readonly string[]
}

/** What the accessibility description says about the columns of a pixel series. */
export interface A11yHeight {
  name: string
  domain: [number, number]
  tallest: { name: string; value: number }[]
}

/**
 * The build sink a pixel series feeds while it lays out its dots: the height
 * half of the series, implemented by the module's `PixelColumns`.
 */
export interface ColumnSink {
  /** Whether it is drawing (height, geo grid, tilted or on a globe). False: the core skips the sink. */
  readonly columns: boolean
  /** Radial spikes on a globe: the core reports dots behind the horizon too. */
  readonly radial: boolean
  /** Start of `buildGeo`: forget the runs; `half` is the dot's half width, `squash` is `viewport.tiltCos`. */
  begin(half: number, squash: number): void
  /** Each kept place, in scan order, after the dot was drawn (or skipped as hidden). */
  dot(
    index: number,
    row: number,
    col: number,
    x: number,
    y: number,
    depth: number,
    hidden: boolean,
  ): void
  /** End of `buildGeo`: finalise runs and sort them. */
  end(): void
  /** `reproject()`: drop height values, the scale and the binned cache. */
  reset(): void
  /** Notes for `advise()`. */
  advise(): string[]
}

/** The height half of a pixel series. Builder 3 repoints this to `../elevation/PixelColumns`. */
export type PixelColumns = ColumnSink & Record<string, unknown>

/** A layer of marks the renderer keeps in step with its own lifecycle. */
export interface RendererLayer {
  /** End of `positionSymbols()`: re-place screen-space marks after a camera change. */
  position?(): void
  /** From `clearSeries(seriesId)`. */
  clear?(seriesId: string): void
  /** From `destroy()`, before the maps are cleared. */
  destroy?(): void
  /** Consulted by `markFor` after the core lookups. */
  markFor?(seriesId: string, key: string | number): SVGElement | undefined
}

/** The elevation module as the core sees it, one per map. */
export interface ElevationRuntime {
  // options level: pure, recomputable from the options
  /** The tilt `geo.view.tilt: 'auto'` resolves to: 35 when a series stands columns, else 0. */
  autoTilt(series: readonly Series[]): number
  /** The column and radial part of `_tiltViewKey`. */
  viewKey(series: readonly Series[], globe: boolean): string
  /**
   * Fit the projection with room for the tallest column or radial mark, and
   * keep each pixel series' tallest column for `pixelColumns` (it calls
   * `viewport.fit` itself).
   */
  fit(target: unknown, padding: Padding, series: readonly Series[], geo: NormalizedGeo | null): void
  /** Whether the options stand marks off the map (the `elevation` gate). */
  premium(series: readonly Series[], tilt: number, globe: boolean): boolean

  // series
  /** The height half of a pixel series, or null when it has no `height`. */
  pixelColumns(series: PixelSeries): PixelColumns | null
  spikeSeries(args: SpikeSeriesArgs): SpikeSeries

  // drawing
  drawSpikes(series: SpikeSeries): void
  /** Every draw of a pixel series, columns or not. */
  drawColumns(series: PixelSeries, tween: boolean): void
  /** The entrance: grow every series' columns in a ripple. False when there is nothing to grow. */
  grow(speed: number): boolean
  /** Land every column motion on its final heights (export). */
  settle(): void
  /** Tint a hovered or focused mark's faces and raise its columns; tint a spike's halves. */
  hover(series: PixelSeries | SpikeSeries, markKey: string | number, el: Element | null): void
  /** Undo `hover` for the mark that was hovered. */
  unhover(seriesId: string, markKey: string | number, el: Element | null): void
  /** `states.hover.lift` as drawn. */
  liftHeight(): number
  /** The faces of a region's columns, for selection styles. */
  columnsFor(seriesId: string, key: string | number): readonly SVGPathElement[]
  /** A spike's group, for selection styles. */
  spikeFor(seriesId: string, key: string | number): SVGGElement | undefined

  // legend and accessibility
  /** The height-key sections for a pixel series with columns or a spike series. */
  legend(series: PixelSeries | SpikeSeries): LegendSection[]
  /** Whether the zoom crossed a level since the height key was drawn. */
  legendStale(zoom: number): boolean
  /** The a11y sentence about what the columns show. */
  describe(series: PixelSeries): A11yHeight | undefined

  /** Stop every column motion where it is (teardown). */
  destroy(): void
}

export type ElevationModule = ApexMapsModule<'elevation', ElevationHost, ElevationRuntime>

/** The module interfaces by name, for `findModule`. */
export interface ModuleTypes {
  story: StoryModule
  elevation: ElevationModule
}
