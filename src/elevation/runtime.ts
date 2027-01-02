/**
 * The elevation module's runtime on one map: the room the fit leaves for
 * columns and radial marks, the column half of each pixel series, the spike
 * series, their layers on the page, the grow and the tweens, the hover lift,
 * and the height keys.
 *
 * The core reaches it only through `ElevationRuntime`, and it reaches the map
 * only through `ElevationHost` and the core functions in its `kit`, so this
 * file, like the rest of the module, loads nothing from the core at runtime.
 *
 * @module elevation/runtime
 */
import type { LegendSection } from '../components/Legend'
import type {
  A11yHeight,
  ColumnPixels,
  ColumnRenderer,
  ElevationHost,
  ElevationRuntime,
  SpikeSeriesArgs,
  SpikeSeriesView,
} from '../modules/hosts'
import type { NormalizedGeo, Padding, PixelSeriesOptions, Series, WorldPoint } from '../types'
import { ColumnLayer } from './ColumnLayer'
import { ColumnMotion } from './ColumnMotion'
import type { ColumnTween } from './ColumnMotion'
import { HEIGHT_KEY_TALLEST, heightKeyFigure } from './HeightKey'
import type { HeightKeyLook, HeightLegendEntry } from './HeightKey'
import { PixelColumns } from './PixelColumns'
import type { ColumnFaceSpec, ColumnHeights } from './PixelColumns'
import { SpikeLayer } from './SpikeLayer'
import { SpikeSeries } from './Spike'
import {
  CAP_SHARE,
  DEFAULT_TILT,
  heightOptionsOf,
  pixelHeightCap,
  RADIAL_CAP_SHARE,
  radialRoomLimit,
  wantsColumns,
} from './shared'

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

/** A grow or tween in progress for one pixel series. */
interface Playing {
  motion: ColumnMotion
  series: ColumnPixels
  /** The heights it is heading for. */
  to: ColumnHeights
  /** The runs it keeps faces for while it plays. */
  keep: Set<string>
}

/** `ElevationModule.attach`: the elevation runtime for one map. */
export function attachElevation(host: ElevationHost): ElevationRuntime {
  return new ElevationRuntimeImpl(host)
}

class ElevationRuntimeImpl implements ElevationRuntime {
  private readonly host: ElevationHost
  /**
   * The tallest column each pixel series with height may draw, by series index,
   * in screen pixels at the opening zoom. Measured while fitting, because the
   * fit leaves exactly this much room above the tilted ground, and handed to
   * the series so the columns are exactly as tall as the room made for them.
   */
  private caps = new Map<number, number>()
  /** The grow or tween each pixel series' columns are in, by series id. */
  private readonly playing = new Map<string, Playing>()
  /** The heights each pixel series' columns were last left standing at, by series id. */
  private readonly drawn = new Map<string, ColumnHeights>()
  /** The zoom level the height key was last drawn for, since columns ride the zoom. */
  private keyLevel: number | null = null
  /** This map's layers on the page, made on first draw for the renderer they belong to. */
  private layersFor: ColumnRenderer | null = null
  private columnLayer: ColumnLayer | null = null
  private spikeLayer: SpikeLayer | null = null

  constructor(host: ElevationHost) {
    this.host = host
  }

  // --- options --------------------------------------------------------------

  autoTilt(series: readonly Series[]): number {
    return series.some((s) => wantsColumns(s as never)) ? DEFAULT_TILT : 0
  }

  viewKey(series: readonly Series[], globe: boolean): string {
    return series
      .map((s, i) => {
        const options = s as { type?: string; direction?: string; visible?: boolean }
        if (
          options.visible !== false &&
          ((options.type === 'spike' && options.direction === 'radial') ||
            (globe && options.type === 'pixel' && !!heightOptionsOf(s as never)))
        ) {
          return `${i}|radial|${JSON.stringify(heightOptionsOf(s as never)?.range ?? null)}`
        }
        if (!wantsColumns(s as never)) return ''
        const p = s as PixelSeriesOptions
        const h = typeof p.height === 'object' ? p.height : {}
        return `${i}|${JSON.stringify(h.range ?? null)}|${p.spacing}|${p.shape}|${p.lattice}`
      })
      .join(';')
  }

  premium(series: readonly Series[], tilt: number, globe: boolean): boolean {
    return series.some((s) => {
      if (!s || typeof s !== 'object' || s.visible === false) return false
      if (tilt > 0 && wantsColumns(s as never)) return true
      if (!globe) return false
      // Standing off a globe: a pixel series with height (any grid, since a
      // globe draws a screen grid on the geo grid), or spikes asked to stand
      // radially. Spikes standing up the screen are free, as bubbles are.
      if (s.type === 'pixel') return !!heightOptionsOf(s)
      return s.type === 'spike' && (s as { direction?: string }).direction === 'radial'
    })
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
  fit(
    target: unknown,
    padding: Padding,
    series: readonly Series[],
    geo: NormalizedGeo | null,
  ): void {
    const viewport = this.host.viewport
    this.caps = new Map()
    // A globe whose marks stand radially off it leaves room round the disc for
    // the tallest of them, which stands its whole length where it meets the
    // limb: a globe filling the plot would have those cut off by the plot's
    // edge, which is exactly where they show. The automatic tallest is a share
    // of the radius, so the shrink is worked out from the first fit, in one go.
    const radial = viewport.isGlobeView ? this.radialHeadroom(series) : null
    if (radial) {
      viewport.fit(target, padding)
      const r = viewport.projection?.scale() ?? 0
      // Held to the limit the series hold their tallest to: a globe fitted to a
      // region can have a radius many times the plot, and a share of that
      // would leave no room for the globe at all.
      const room = Math.min(
        radialRoomLimit(viewport),
        Math.max(radial.px, (r * radial.share) / (1 + radial.share)),
      )
      if (room > 0.5) viewport.fit(target, growPadding(padding, room))
      return
    }
    const pixels = series
      .map((s, i) => [s, i] as const)
      .filter(([s]) => wantsColumns(s as never)) as (readonly [PixelSeriesOptions, number])[]
    if (!geo || !(viewport.tilt > 0) || !pixels.length) {
      viewport.fit(target, padding)
      return
    }
    const measure = () => {
      let tallest = 0
      for (const [options, i] of pixels) {
        const cap = pixelHeightCap(viewport, options, geo, this.host.kit) ?? 0
        this.caps.set(i, cap)
        tallest = Math.max(tallest, cap)
      }
      return tallest
    }
    const shorter = Math.min(viewport.width, viewport.height)
    const explicit = pixels.every(([s]) => {
      const range = typeof s.height === 'object' ? s.height.range : undefined
      return !!range && Number.isFinite(range[1])
    })
    const first = explicit ? measure() : Math.max(CAP_SHARE * shorter, measure())
    viewport.fit(target, padding, first)
    if (explicit) return
    const room = measure()
    if (Math.abs(room - first) > 0.5) viewport.fit(target, padding, room)
  }

  /**
   * How much room a globe's radial marks need past the limb: the largest
   * explicit tallest, in pixels, and the largest automatic one, as a share of
   * the radius. Null when nothing stands radially off it. Spikes standing up
   * the screen ask for none, as bubbles do not.
   */
  private radialHeadroom(series: readonly Series[]): { px: number; share: number } | null {
    let px = 0
    let share = 0
    let any = false
    // An explicit tallest is held to the same limit the series draw at, or a
    // range taller than the plot would squeeze the globe to a point.
    const limit = radialRoomLimit(this.host.viewport)
    for (const s of series) {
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

  // --- series ---------------------------------------------------------------

  pixelColumns(series: ColumnPixels): PixelColumns | null {
    if (!heightOptionsOf(series.config)) return null
    return new PixelColumns(series, this.host.kit, () => this.caps.get(series.index))
  }

  spikeSeries(args: SpikeSeriesArgs): SpikeSeries {
    return new SpikeSeries({ ...args, kit: this.host.kit })
  }

  /** This map's column and spike layers, added to its renderer on first use. */
  private layers(): { columns: ColumnLayer; spikes: SpikeLayer } | null {
    const renderer = this.host.renderer()
    if (!renderer) return null
    if (renderer !== this.layersFor || !this.columnLayer || !this.spikeLayer) {
      this.layersFor = renderer
      this.columnLayer = new ColumnLayer(renderer, this.host.kit)
      this.spikeLayer = new SpikeLayer(renderer, this.host.kit)
      renderer.addLayer(this.columnLayer)
      renderer.addLayer(this.spikeLayer)
    }
    return { columns: this.columnLayer, spikes: this.spikeLayer }
  }

  // --- drawing --------------------------------------------------------------

  /** Draw a spike series at the current zoom, far spikes clipped outside the globe. */
  drawSpikes(series: SpikeSeries): void {
    const layers = this.layers()
    if (!layers) return
    layers.spikes.draw({
      spikes: series.spikes(this.host.viewport.camera.k || 1),
      seriesId: series.id,
      batched: series.batched,
      opacity: series.config.opacity ?? 0.9,
      stroke: series.config.stroke,
      disc: series.direction === 'radial' ? series.disc() : null,
    })
    // A spike that has just turned into view past the limb is a new element,
    // which has not been told about the selection yet.
    this.host.restyleSelection()
  }

  /**
   * Stand a pixel series' columns at their heights: tweened there after a data
   * update or a legend toggle (`tween`), put there directly by any other draw.
   *
   * A tween starts from the heights on screen, which mid-way through another
   * tween or the grow are that motion's current frame, so a second update
   * carries on from where the columns are. A draw that is not an update (a
   * resize, or a legend that changed height and refitted the plot) leaves a
   * motion of the same series running when it is still heading for the same
   * heights: each frame builds the outlines from the series as it stands, so the
   * columns follow the new projection without starting over.
   */
  drawColumns(series: ColumnPixels, tween: boolean): void {
    if (!this.host.renderer()) return
    const id = series.id
    const target = columnsOf(series)?.columnHeights() ?? new Map<string, Float64Array>()
    const playing = this.playing.get(id)
    if (playing?.motion.running) {
      if (!tween && playing.series === series && sameHeights(playing.to, target)) {
        this.paint(series, playing.motion.current(), playing.keep)
        return
      }
      playing.motion.stop()
    }
    this.playing.delete(id)
    const from = playing?.motion.running === false ? playing.motion.current() : undefined
    const start = from ?? this.drawn.get(id)

    if (tween && start && target.size && !sameHeights(start, target)) {
      const duration = this.motionMs(series)
      if (duration > 0) {
        const tweens: ColumnTween[] = []
        for (const [key, to] of target)
          tweens.push({ key, from: start.get(key) ?? null, to, delay: 0 })
        if (this.play(series, target, tweens, duration, 'cubicInOut')) return
      }
    }
    this.paint(series, target, null)
  }

  /**
   * Start a grow or a tween. False when there was nothing to play, in which
   * case the caller paints the final heights itself.
   */
  private play(
    series: ColumnPixels,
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
      ease: this.host.kit.resolveEase(ease),
      paint: (heights, done) => {
        if (done) {
          this.playing.delete(series.id)
          this.paint(series, heights, null)
        } else {
          this.paint(series, heights, keep)
        }
      },
    })
    if (!motion) return false
    this.playing.set(series.id, { motion, series, to, keep })
    return true
  }

  /**
   * Write a pixel series' columns at the given heights. A frame of a motion
   * (`keep` set) rewrites outlines only when every face is already there;
   * anything else goes through the full draw, which creates and orders faces
   * and gives them their fills, and then the selection and the hover are put
   * back on them.
   */
  private paint(
    series: ColumnPixels,
    heights: ColumnHeights,
    keep: ReadonlySet<string> | null,
  ): void {
    const layers = this.layers()
    if (!layers) return
    const cols = columnsOf(series)
    const faces = cols?.columnFaces(heights, keep ?? undefined) ?? []
    const hovered = this.host.hovered()
    if (!keep || !layers.columns.move(faces, series.id)) {
      layers.columns.draw(faces, series.id, cols?.radial ? cols.disc() : null)
      // A face created by this draw (a region rising off the ground) has not
      // been told about the selection yet; the region paths kept theirs.
      this.host.restyleSelection()
      if (hovered?.seriesId === series.id) this.tint(series, hovered.markKey)
    }
    if (!keep) this.drawn.set(series.id, heights)
    if (hovered?.seriesId === series.id) this.lift(series, hovered.markKey, heights)
  }

  /**
   * How long a column tween runs, in ms: the map's animation speed, or 0 when
   * the map is not animating, when the reader asked for reduced motion, or when
   * the faces and the other marks together are past the motion budget, where
   * rewriting every outline each frame would drop frames.
   */
  private motionMs(series: ColumnPixels): number {
    const speed = this.host.markAnimationMs()
    if (speed <= 0) return 0
    const faces = columnsOf(series)?.columnFaceCount() ?? 0
    const budget = this.host.kit.motionBudget(this.host.markCount() + faces)
    return budget.animate && budget.properties === 'all' ? speed : 0
  }

  /** The heights a pixel series' columns stand at on screen now. */
  private heightsNow(series: ColumnPixels, cols: PixelColumns): ColumnHeights {
    const playing = this.playing.get(series.id)
    if (playing?.motion.running) return playing.motion.current()
    return this.drawn.get(series.id) ?? cols.columnHeights()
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
  grow(speed: number): boolean {
    const { host } = this
    const geo = host.geo()
    const bounds = geo ? host.viewport.measure(geo.collection) : null
    if (!bounds || !host.renderer()) return false
    const origin: WorldPoint = [
      (bounds[0][0] + bounds[1][0]) / 2,
      (bounds[0][1] + bounds[1][1]) / 2,
    ]
    const pace = speed / 350
    let grew = false
    for (const target of host.targets()) {
      const series = target as unknown as ColumnPixels
      const cols = target.kind === 'features' ? columnsOf(series) : null
      if (!cols?.columns) continue
      const budget = host.kit.motionBudget(host.markCount() + cols.columnFaceCount())
      if (!budget.animate || budget.properties !== 'all') continue
      const heights = cols.columnHeights()
      const centres = cols.columnCentres()
      const ordered = host.kit.orderFromPoint([...heights.keys()], origin, (key) =>
        centres.get(key),
      )
      const tweens: ColumnTween[] = ordered.map(({ item, order }) => ({
        key: item,
        from: null,
        to: heights.get(item)!,
        delay: order * GROW_SPREAD * pace,
      }))
      if (this.play(series, heights, tweens, GROW_EACH * pace, 'cubicOut')) grew = true
    }
    return grew
  }

  settle(): void {
    for (const { motion } of [...this.playing.values()]) motion.settle()
    this.playing.clear()
  }

  destroy(): void {
    for (const { motion } of this.playing.values()) motion.stop()
    this.playing.clear()
  }

  // --- hover ----------------------------------------------------------------

  hover(
    series: ColumnPixels | SpikeSeriesView,
    markKey: string | number,
    el: Element | null,
  ): void {
    if (series.kind === 'spikes') {
      // A spike is a group of two halves, each with a fill of its own to tint.
      if (!el) return
      const { kit, element } = this.host
      kit.clearColorCache(element)
      const amount = this.host.config().states?.hover?.brightness ?? 0.08
      kit.withColorScope(element, () => {
        for (const half of Array.from(el.querySelectorAll('[data-fill]'))) {
          const base = half.getAttribute('data-fill')
          if (base) half.setAttribute('fill', kit.darken(base, amount))
        }
      })
      return
    }
    // A region's columns stand over its dots and hide them, so the hover tint
    // goes on the faces as well, or the reader would see no feedback at all;
    // and they rise, above every other column, which also brings a region
    // hidden behind taller ones into view. Focus arrives here too.
    this.tint(series, markKey)
    if (columnsOf(series)?.columns) this.lift(series, markKey)
  }

  unhover(seriesId: string, markKey: string | number, el: Element | null): void {
    if (el?.classList.contains('apexmaps-spike')) {
      for (const half of Array.from(el.querySelectorAll('[data-fill]'))) {
        const base = half.getAttribute('data-fill')
        if (base) half.setAttribute('fill', base)
      }
    }
    for (const face of this.columnsFor(seriesId, markKey)) {
      const base = face.getAttribute('data-fill')
      if (base) face.setAttribute('fill', base)
      face.classList.remove('is-hovered')
    }
    this.columnLayer?.lift([])
  }

  /** Darken a hovered region's column faces, as its dots are darkened. */
  private tint(series: ColumnPixels, markKey: string | number): void {
    const states = this.host.config().states?.hover
    if (states?.enabled === false) return
    const faces = this.columnsFor(series.id, markKey)
    if (!faces.length) return
    const { kit, element } = this.host
    kit.clearColorCache(element)
    const amount = states?.brightness ?? 0.08
    kit.withColorScope(element, () => {
      for (const face of faces) {
        const base = face.getAttribute('data-fill')
        if (base) face.setAttribute('fill', kit.darken(base, amount))
        face.classList.add('is-hovered')
      }
    })
  }

  liftHeight(): number {
    const states = this.host.config().states?.hover
    if (states?.enabled === false) return 0
    const lift = states?.lift ?? DEFAULT_LIFT
    return Number.isFinite(lift) && lift > 0 ? lift : 0
  }

  /**
   * Raise a hovered or focused region's columns above every other column, or
   * take the raised copy down when there is nothing to raise.
   */
  private lift(series: ColumnPixels, markKey: string | number, heights?: ColumnHeights): void {
    const layers = this.layers()
    const geo = this.host.geo()
    if (!layers || !geo) return
    const cols = columnsOf(series)
    const lift = cols?.columns ? this.liftHeight() : 0
    const feature = lift > 0 ? geo.features.find((f) => (f.key || f.index) === markKey) : null
    if (!feature || !cols) {
      layers.columns.lift([])
      return
    }
    const { kit, element } = this.host
    const amount = this.host.config().states?.hover?.brightness ?? 0.08
    kit.clearColorCache(element)
    const faces: ColumnFaceSpec[] = kit.withColorScope(element, () =>
      cols
        .liftFaces(feature, lift, heights ?? this.heightsNow(series, cols))
        .map((face) => ({ ...face, fill: kit.darken(face.fill, amount) })),
    )
    layers.columns.lift(faces, lift, this.host.markAnimationMs() > 0)
  }

  columnsFor(seriesId: string, key: string | number): readonly SVGPathElement[] {
    return this.columnLayer?.columnsFor(seriesId, key) ?? []
  }

  spikeFor(seriesId: string, key: string | number): SVGGElement | undefined {
    return this.spikeLayer?.spikeFor(seriesId, key)
  }

  // --- legend and accessibility ---------------------------------------------

  legend(series: ColumnPixels | SpikeSeriesView): LegendSection[] {
    const { host } = this
    const text = host.text()
    if (series.kind === 'spikes') {
      // Reference spikes side by side, as the map draws its own. Radial
      // spikes show their whole length only where they stand at the limb,
      // so the key says that is what it measures.
      const spikes = series as SpikeSeries
      const heights: HeightLegendEntry[] = spikes.heightKey(HEIGHT_KEY_TALLEST).map((e) => ({
        value: e.value,
        label: e.label,
        height: e.radius,
      }))
      if (!heights.length) return []
      const title = spikes.legendTitle()
      const look: HeightKeyLook = {
        shape: 'spike',
        tilt: 0,
        shading: spikes.config.height?.shading,
        width: spikes.width,
      }
      return [
        {
          title: spikes.direction === 'radial' ? `${title ?? 'Height'}, at the limb` : title,
          ownTitle: true,
          figure: heightKeyFigure(heights, look, text.spikeLegend, host.kit),
          seriesIndex: spikes.index,
        },
      ]
    }
    // The key to the columns, beside the key to their colours. Drawn at the
    // zoom level the reader is at, because the columns ride the zoom.
    const cols = columnsOf(series)
    if (!cols?.columns) return []
    const viewport = host.viewport
    const level = host.kit.clusterLevel(viewport.camera.k)
    this.keyLevel = level
    const heights = cols.heightKey(host.kit.levelScale(level), HEIGHT_KEY_TALLEST)
    if (!heights.length) return []
    // On a globe the dots stand as radial spikes, which show their whole
    // length only at the limb, and the key says so.
    const shading = cols.options.shading
    const look: HeightKeyLook = cols.radial
      ? { shape: 'spike', tilt: 0, shading, width: 4 }
      : { shape: series.shape, tilt: viewport.tilt, shading }
    const label = look.shape === 'spike' ? text.spikeLegend : text.heightLegend
    return [
      {
        title: cols.radial ? `${cols.heightLabel()}, at the limb` : cols.heightLabel(),
        ownTitle: true,
        figure: heightKeyFigure(heights, look, label, host.kit),
        seriesIndex: series.index,
      },
    ]
  }

  legendStale(zoom: number): boolean {
    return (
      this.keyLevel !== null &&
      this.host.kit.clusterLevel(zoom) !== this.keyLevel &&
      this.host
        .targets()
        .some((s) => s.kind === 'features' && !!columnsOf(s as unknown as ColumnPixels)?.columns)
    )
  }

  /**
   * The sentence about what a pixel series' columns show: what the height is,
   * its range, and the three tallest. Only when the columns are drawn, since a
   * height drawn flat shows nothing to describe.
   */
  describe(series: ColumnPixels): A11yHeight | undefined {
    const cols = columnsOf(series)
    const geo = this.host.geo()
    if (!cols?.columns || !geo) return undefined
    const title = this.host.kit.featureTitle
    const valued = geo.features
      .map((f) => ({ name: title(f), value: cols.heightFor(f) }))
      .filter((e): e is { name: string; value: number } => e.value != null && e.value > 0)
      .sort((a, b) => b.value - a.value)
    if (!valued.length) return undefined
    return {
      name: cols.heightLabel(),
      domain: [valued[valued.length - 1].value, valued[0].value],
      tallest: valued.slice(0, 3),
    }
  }
}

/** The column half this module built for a pixel series, or null. */
function columnsOf(series: ColumnPixels): PixelColumns | null {
  const cols = series.elevation
  return cols instanceof PixelColumns ? cols : null
}

/** A padding grown by `extra` pixels on every side. */
function growPadding(padding: Padding, extra: number): Padding {
  if (typeof padding === 'number') return padding + extra
  return {
    top: (padding.top ?? 0) + extra,
    right: (padding.right ?? 0) + extra,
    bottom: (padding.bottom ?? 0) + extra,
    left: (padding.left ?? 0) + extra,
  }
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
