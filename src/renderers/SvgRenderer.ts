/**
 * SVG renderer.
 *
 * The hybrid layering is set up here even
 * though only the SVG tier exists, because layer order is the part that is
 * expensive to change later:
 *
 * ```
 *   overlay   (screen space)  labels, annotations, focus  <- crisp text, a11y
 *   symbols   (screen space)  bubbles, endpoint dots      <- constant size
 *   regions   (world space)   annotation areas            <- camera transform
 *   marks     (world space)   feature fills, arcs         <- camera transform
 *   base      (world space)   sphere, graticule           <- camera transform
 * ```
 *
 * Annotation areas sit above the fills and below the symbols on purpose: a
 * translucent "this region" highlight belongs over the choropleth it qualifies,
 * but drawing it over the bubbles would veil the data it is pointing at.
 *
 * World-space content sits under a single `<g>` carrying the camera transform, so
 * a pan costs one attribute write regardless of feature count, and strokes use
 * `vector-effect: non-scaling-stroke` so borders keep their weight when zoomed.
 *
 * Symbols are the exception: a bubble must **not** grow when the reader zooms in,
 * because its radius encodes a value. They therefore live in screen space and are
 * repositioned per camera frame, which is two attribute writes per symbol. That is
 * fine for the hundreds-to-low-thousands range this renderer is built for, and
 * clustering bounds the count above it.
 *
 * @module renderers/SvgRenderer
 */

import { svg, setAttrs, empty, remove } from '../utils/dom'
import { PaintRegistry } from './Paint'
import type { FeaturePaint } from './Paint'
import type { Viewport } from '../geo/Viewport'
import type { NormalizedFeature, StrokeOptions, WorldPoint } from '../types'

/** Below this stroke width a line needs an invisible wider path to be hoverable. */
const MIN_HIT_WIDTH = 8

/*
 * Two bounds on how far a ground-anchored flow may follow the camera, one per
 * property, because each degenerates in its own way and at its own zoom. Between
 * them the beads are frozen past six times the opening view: whatever the camera
 * does after that, the flow looks the same.
 *
 * There is deliberately no third bound on the pace, because the pace does not
 * follow the camera at all. See `applyFlowScale`.
 */

/**
 * How much larger than its calibrated size a bead may get.
 *
 * Routes carry `non-scaling-stroke` and keep their width however far the reader
 * zooms, so an uncapped bead ends up a blob sitting on a hairline.
 */
const MAX_BEAD_GROWTH = 3

/**
 * How much further apart the beads may spread.
 *
 * Spreading is the point of anchoring them to the ground, and it is what keeps the
 * bead count on a route constant instead of the route turning back into a dotted
 * line at 3x, so this bound is the loosest of the three. It exists because the
 * viewport does not grow with the zoom: at 256x an unbounded spacing is 14,000
 * pixels, one bead passes a given point every eighty seconds, and a reader who
 * zoomed in to look at the traffic finds a static line.
 */
const MAX_SPACING_GROWTH = 6

export interface SymbolSpec {
  /** Stable identity within the series, used for the DOM key and hit-testing. */
  key: string
  /** Index within the series, carried on the DOM for event resolution. */
  item: number
  world: WorldPoint
  radius: number
  fill: string
  stroke?: StrokeOptions
  opacity?: number
}

/**
 * One cell of a hexbin lattice, already outlined in world space.
 *
 * The `d` arrives built rather than being derived here from a centre and a
 * radius, because every cell in a layer is the same hexagon translated: the
 * series builds the ring once and offsets it, which is what keeps ten thousand
 * cells to roughly the cost of one.
 */
export interface BinSpec {
  /** The cell's lattice coordinates, stable while the lattice is. */
  key: string
  item: number
  d: string
  fill: string
}

/**
 * A shaped, optionally labelled screen-space mark: a marker or a point cluster.
 *
 * Drawn as a `<g transform>` wrapping a path and an optional label, so however
 * many parts a mark has, moving it stays one attribute write.
 */
export interface MarkSpec {
  key: string
  /** Index into the series' items, or -1 for a cluster. */
  item: number
  /** Index into the series' clusters, or -1 for a single mark. */
  cluster: number
  world: WorldPoint
  /** Path data centred on the origin, or with its tip there when point-anchored. */
  d: string
  pointAnchored?: boolean
  fill: string
  stroke?: StrokeOptions
  opacity?: number
  label?: string
  labelSize?: number
  /**
   * Ink for the label, which the mark decides rather than the stylesheet: a
   * cluster count sits on the cluster's own fill, and that fill is the caller's.
   * Left unset the text inherits, which is only safe when nothing is behind it.
   */
  labelFill?: string
  /** Radius of the invisible hit circle, so small shapes stay clickable. */
  hitRadius?: number
}

/**
 * One face of a pixel map's columns, outlined in world space. Faces arrive in
 * the order they must be painted, back row first (see `series/Pixel`).
 */
export interface ColumnFaceSpec {
  /** Stable within the series while the lattice is: row, region and face. */
  key: string
  /** The region's feature index, so the face answers the pointer as its region. */
  item: number
  featureKey: string
  /** The lattice row, back to front, which is the order the faces are painted in. */
  row: number
  d: string
  fill: string
  /** The light rim a top carries. */
  stroke?: string
  /**
   * A globe's spike behind the sphere: drawn in a group clipped to the outside
   * of the disc, under every spike on the near side.
   */
  far?: boolean
}

/**
 * One spike: a base in world space and its outline relative to it in screen
 * pixels, so a pan or a zoom moves it with one write and never reshapes it.
 * Spikes arrive in the order they must be painted (see `series/Spike`).
 */
export interface SpikeSpec {
  key: string
  item: number
  world: WorldPoint
  /** The tip, relative to the base, in screen pixels. */
  tip: [number, number]
  /** The base's right-hand corner, relative to the base; the left is its mirror. */
  side: [number, number]
  /** Behind a globe: drawn in the group clipped to the outside of the disc. */
  far: boolean
  /** The lit half, which is the whole spike under the shaded half: the exact colour. */
  fill: string
  /** The shaded right-hand half. */
  shade: string
}

/** A globe's disc in world space, which far spikes are clipped to the outside of. */
export interface DiscSpec {
  cx: number
  cy: number
  r: number
}

/**
 * Spikes painted per band when batched: this many bands, each a few paths.
 * Enough that a tall spike in front still covers most of what is behind it,
 * few enough that a batched series stays a handful of elements.
 */
const SPIKE_BANDS = 8

/** Identifies a renderer in the ids of the clip paths it puts in its defs. */
let RENDERER_SEQ = 0

export interface PathSpec {
  key: string
  item: number
  /** Path data in world space. */
  d: string
  stroke: string
  width: number
  opacity?: number
  dashArray?: string
  /** Beads travelling along this path. See `series/flow`. */
  flow?: FlowSpec
}

/**
 * A resolved flow: everything the dashed companion path needs, in screen pixels
 * and seconds. Built by `series/flow`, which is where the reasoning lives.
 */
export interface FlowSpec {
  /** Dash length. Near zero with a round cap is a dot. */
  dash: number
  gap: number
  /** Stroke width, which is the bead's diameter. */
  width: number
  color: string
  opacity: number
  /** Seconds to advance one full period. Zero paints the beads without motion. */
  duration: number
  /** Negative seconds, so a staggered route starts mid-pattern rather than pausing. */
  delay: number
  /**
   * `'zoom'` anchors the beads to the ground: every number above is multiplied by
   * how far the camera has zoomed from the view the map opened at, so a bead stays
   * over the same stretch of route. `'screen'` holds them at a fixed size and
   * spacing however far the reader zooms.
   */
  scale: 'zoom' | 'screen'
}

export class SvgRenderer {
  static readonly kind = 'svg' as const

  readonly viewport: Viewport
  root: SVGSVGElement | null = null
  world: SVGGElement | null = null
  baseLayer: SVGGElement | null = null
  /** Raster tiles: above the sphere and graticule, under every series. */
  tileLayer: SVGGElement | null = null
  marksLayer: SVGGElement | null = null
  /** World space, above the marks: annotation area highlights. */
  regionLayer: SVGGElement | null = null
  symbolLayer: SVGGElement | null = null
  overlayLayer: SVGGElement | null = null
  defs: SVGDefsElement | null = null
  /** Pattern and image fills, which are document resources rather than attributes. */
  paints: PaintRegistry | null = null

  private readonly pathsByKey = new Map<string, SVGPathElement>()
  /**
   * Column faces, kept apart from `pathsByKey` so the region lookups (`markFor`,
   * the layout morph, pruning) never mistake a face for the region it belongs to.
   */
  private readonly columnsByKey = new Map<string, SVGPathElement>()
  /** The faces of each region, by `seriesId:featureKey`, for hover. */
  private readonly columnsByFeature = new Map<string, SVGPathElement[]>()
  /** Calibrated geometry of live flow paths, so a camera change can rescale them. */
  private readonly flowByKey = new Map<string, FlowSpec>()
  /** The scale factor last written, so an unchanged camera writes nothing. */
  private flowFactor = 1
  private readonly symbolsByKey = new Map<string, SVGCircleElement>()
  private readonly marksByKey = new Map<string, SVGGElement>()
  /** World positions of live symbols, so a camera change can reposition them. */
  private readonly symbolWorld = new Map<string, WorldPoint>()
  private readonly markWorld = new Map<string, WorldPoint>()
  /** One group per spike, by `seriesId:key`, and where its base is. */
  private readonly spikesByKey = new Map<string, SVGGElement>()
  private readonly spikeWorld = new Map<string, WorldPoint>()
  /** A batched series' spikes, by series id, so a camera change can repaint them. */
  private readonly spikeBatches = new Map<string, SpikeSpec[]>()
  /** The disc each spike series' far group is clipped outside of, by series id. */
  private readonly spikeDiscs = new Map<string, DiscSpec>()
  /** World-space clips for a pixel globe's far spikes, by series id. */
  private readonly columnClips = new Map<string, SVGClipPathElement>()
  private readonly uid = RENDERER_SEQ++

  constructor({ viewport }: { viewport: Viewport }) {
    this.viewport = viewport
  }

  mount(
    container: HTMLElement,
    {
      width,
      height,
      background,
      fontFamily,
    }: {
      width: number
      height: number
      background?: string
      fontFamily?: string
    },
  ): SVGSVGElement {
    const root = svg('svg', {
      class: 'apexmaps-svg',
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      // Sized by the container, so the SVG must not impose its own aspect fit.
      preserveAspectRatio: 'none',
      style: {
        display: 'block',
        background: background || 'transparent',
        fontFamily: fontFamily || 'inherit',
        overflow: 'hidden',
        // No `touchAction` here: which touch gestures the surface claims depends
        // on the interaction options, so ApexMaps writes it once they are known.
      },
    })

    this.defs = svg('defs')
    this.paints = new PaintRegistry(this.defs)
    this.world = svg('g', { class: 'apexmaps-world' })
    this.baseLayer = svg('g', { class: 'apexmaps-layer-base' })
    this.tileLayer = svg('g', { class: 'apexmaps-layer-tiles' })
    this.marksLayer = svg('g', { class: 'apexmaps-layer-marks' })
    this.regionLayer = svg('g', { class: 'apexmaps-layer-regions' })
    this.symbolLayer = svg('g', { class: 'apexmaps-layer-symbols' })
    this.overlayLayer = svg('g', { class: 'apexmaps-layer-overlay' })

    this.world.appendChild(this.baseLayer)
    this.world.appendChild(this.tileLayer)
    this.world.appendChild(this.marksLayer)
    this.world.appendChild(this.regionLayer)
    root.appendChild(this.defs)
    root.appendChild(this.world)
    root.appendChild(this.symbolLayer)
    root.appendChild(this.overlayLayer)
    container.appendChild(root)

    this.root = root
    this.applyCamera()
    return root
  }

  resize(width: number, height: number): void {
    if (!this.root) return
    setAttrs(this.root, { width, height, viewBox: `0 0 ${width} ${height}` })
  }

  /**
   * Push the current camera onto the world group, and reposition screen-space
   * symbols. The only work that runs on every pan and zoom frame.
   */
  applyCamera(): void {
    if (this.world) this.world.setAttribute('transform', this.viewport.transform())
    this.positionSymbols()
    this.applyFlowScale()
    // Texture tiles resolve in world space, so without this they grow with the
    // zoom. Image fills are meant to, and are left alone. See `renderers/Paint`.
    this.paints?.applyScale(this.viewport.camera.k)
  }

  /**
   * Re-place every screen-space mark from its cached world position.
   *
   * This is the per-frame cost of screen-space marks, and it is O(marks) rather
   * than O(features): the features themselves ride the world transform untouched.
   */
  positionSymbols(): void {
    for (const [key, world] of this.symbolWorld) {
      const el = this.symbolsByKey.get(key)
      if (!el) continue
      const [sx, sy] = this.viewport.worldToScreen(world)
      el.setAttribute('cx', String(sx))
      el.setAttribute('cy', String(sy))
    }
    for (const [key, world] of this.markWorld) {
      const el = this.marksByKey.get(key)
      if (!el) continue
      const [sx, sy] = this.viewport.worldToScreen(world)
      // One write per mark however many parts it has, which is why marks are
      // groups rather than loose shapes.
      el.setAttribute('transform', `translate(${sx},${sy})`)
    }
    for (const [key, world] of this.spikeWorld) {
      const el = this.spikesByKey.get(key)
      if (!el) continue
      const [sx, sy] = this.viewport.worldToScreen(world)
      el.setAttribute('transform', `translate(${round2(sx)},${round2(sy)})`)
    }
    // A batched series is a few paths in screen space, so a camera change
    // rewrites them; the clip outside a globe's disc follows the disc.
    for (const seriesId of this.spikeBatches.keys()) this.paintSpikeBatch(seriesId)
    for (const seriesId of this.spikeDiscs.keys()) this.placeSpikeClip(seriesId)
  }

  /**
   * Draw (or update) a spike series, in the symbol layer: spikes keep their
   * size as the reader zooms, as bubbles do.
   *
   * Each spike is a group holding two triangles, the whole spike in its exact
   * colour and its right-hand half shaded over it, which is what makes a flat
   * triangle read as a cone standing up. The group carries the data, so the
   * pointer finds the spike whichever half it lands on, and moving a spike is
   * one write to its transform. Groups are kept by key and re-appended only
   * when the paint order changes, which on a turning globe is most frames and
   * on a flat map only when the data changes.
   *
   * Far spikes, whose base has turned behind a globe, go in a group of their
   * own clipped to the outside of the disc (`disc`), so the part of them the
   * globe hides is not drawn across its face. They are painted first, under
   * every spike on the near side.
   *
   * `batched` paints the spikes as a few paths per band of the paint order
   * instead, for series too large for an element each. Those let the pointer
   * through; the map finds a batched spike by proximity.
   */
  drawSpikes({
    spikes,
    seriesId,
    batched = false,
    opacity = 0.9,
    stroke,
    disc = null,
  }: {
    spikes: SpikeSpec[]
    seriesId: string
    batched?: boolean
    opacity?: number
    stroke?: StrokeOptions
    disc?: DiscSpec | null
  }): void {
    if (!this.symbolLayer) return
    const group = this.ensureGroup(this.symbolLayer, seriesId, 'apexmaps-spikes')
    // On the group, not each spike, so where spikes overlap they read as one
    // layer of colour rather than stacking darker where they cross.
    group.setAttribute('opacity', String(opacity))
    const strokeColor = stroke?.color && stroke.color !== 'none' ? stroke.color : null
    const strokeWidth = strokeColor ? (stroke?.width ?? 1) : 0
    if (strokeColor) {
      group.setAttribute('stroke', strokeColor)
      group.setAttribute('stroke-width', String(strokeWidth))
      group.setAttribute('stroke-linejoin', 'round')
    } else {
      group.removeAttribute('stroke')
      group.removeAttribute('stroke-width')
    }

    const far = this.spikeSubgroup(group, 'apexmaps-spikes-far')
    const near = this.spikeSubgroup(group, 'apexmaps-spikes-near')
    if (disc && spikes.some((s) => s.far)) {
      this.spikeDiscs.set(seriesId, disc)
      far.setAttribute('clip-path', `url(#${this.placeSpikeClip(seriesId)})`)
    } else {
      this.spikeDiscs.delete(seriesId)
      remove(this.defs?.querySelector(`#${this.spikeClipId(seriesId)}`) ?? null)
      far.removeAttribute('clip-path')
    }

    if (batched) {
      this.clearSpikeElements(seriesId)
      this.spikeBatches.set(seriesId, spikes)
      this.paintSpikeBatch(seriesId)
      return
    }
    this.spikeBatches.delete(seriesId)
    for (const el of Array.from(group.querySelectorAll('.apexmaps-spike-batch'))) el.remove()

    const seen = new Set<string>()
    const wanted: { far: SVGGElement[]; near: SVGGElement[] } = { far: [], near: [] }
    for (const spec of spikes) {
      const key = `${seriesId}:${spec.key}`
      seen.add(key)
      let el = this.spikesByKey.get(key)
      if (!el) {
        el = svg('g', { class: 'apexmaps-spike' }) as SVGGElement
        el.appendChild(svg('path', { class: 'apexmaps-spike-lit' }))
        el.appendChild(svg('path', { class: 'apexmaps-spike-shade', stroke: 'none' }))
        this.spikesByKey.set(key, el)
      }
      el.setAttribute('data-key', spec.key)
      el.setAttribute('data-item', String(spec.item))
      el.setAttribute('data-series', seriesId)
      const [sx, sy] = this.viewport.worldToScreen(spec.world)
      this.spikeWorld.set(key, spec.world)
      el.setAttribute('transform', `translate(${round2(sx)},${round2(sy)})`)
      const [lit, shade] = el.children as unknown as [SVGPathElement, SVGPathElement]
      lit.setAttribute('d', spikeOutline(0, 0, spec, false))
      shade.setAttribute('d', spikeOutline(0, 0, spec, true))
      // What hover tints from and returns to, read off each half.
      lit.setAttribute('fill', spec.fill)
      lit.setAttribute('data-fill', spec.fill)
      shade.setAttribute('fill', spec.shade)
      shade.setAttribute('data-fill', spec.shade)
      ;(spec.far ? wanted.far : wanted.near).push(el)
    }
    for (const [key, el] of this.spikesByKey) {
      if (!key.startsWith(`${seriesId}:`) || seen.has(key)) continue
      remove(el)
      this.spikesByKey.delete(key)
      this.spikeWorld.delete(key)
    }
    reorder(far, wanted.far)
    reorder(near, wanted.near)
  }

  /** A spike series' far or near group, created on first use, far first. */
  private spikeSubgroup(group: SVGGElement, className: string): SVGGElement {
    let sub = group.querySelector<SVGGElement>(`:scope > g.${className}`)
    if (!sub) {
      sub = svg('g', { class: className }) as SVGGElement
      if (className === 'apexmaps-spikes-far') group.insertBefore(sub, group.firstChild)
      else group.appendChild(sub)
    }
    return sub
  }

  private spikeClipId(seriesId: string): string {
    return `apexmaps-spike-clip-${this.uid}-${seriesId}`
  }

  /**
   * Write the clip outside a spike series' globe: the whole plot and well past
   * it, less the disc, filled even-odd. In screen space, like the spikes, so
   * it follows the disc as the camera moves. Returns its id.
   */
  private placeSpikeClip(seriesId: string): string {
    const id = this.spikeClipId(seriesId)
    const disc = this.spikeDiscs.get(seriesId)
    if (!this.defs || !disc) return id
    let clip = this.defs.querySelector<SVGClipPathElement>(`#${id}`)
    if (!clip) {
      clip = svg('clipPath', { id, clipPathUnits: 'userSpaceOnUse' }) as SVGClipPathElement
      clip.appendChild(svg('path', { 'clip-rule': 'evenodd' }))
      this.defs.appendChild(clip)
    }
    const [cx, cy] = this.viewport.worldToScreen([disc.cx, disc.cy])
    const r = disc.r * (this.viewport.camera.k || 1)
    const w = this.viewport.width || 1000
    const h = this.viewport.height || 1000
    clip.firstElementChild?.setAttribute('d', outsideDisc(cx, cy, r, w, h))
    return id
  }

  /** Repaint a batched spike series from its specs at the current camera. */
  private paintSpikeBatch(seriesId: string): void {
    const spikes = this.spikeBatches.get(seriesId)
    const group = this.symbolLayer?.querySelector<SVGGElement>(`g[data-series="${seriesId}"]`)
    if (!spikes || !group) return
    const far = this.spikeSubgroup(group, 'apexmaps-spikes-far')
    const near = this.spikeSubgroup(group, 'apexmaps-spikes-near')
    const paint = (target: SVGGElement, list: SpikeSpec[]) => {
      // Consecutive bands of the paint order; within a band one path per
      // colour for the spikes and one per shade for their shaded halves.
      const out: { fill: string; d: string; shade: boolean }[] = []
      const size = Math.max(1, Math.ceil(list.length / SPIKE_BANDS))
      for (let start = 0; start < list.length; start += size) {
        const lit = new Map<string, string>()
        const shaded = new Map<string, string>()
        for (const spec of list.slice(start, start + size)) {
          const [sx, sy] = this.viewport.worldToScreen(spec.world)
          lit.set(spec.fill, (lit.get(spec.fill) ?? '') + spikeOutline(sx, sy, spec, false))
          shaded.set(spec.shade, (shaded.get(spec.shade) ?? '') + spikeOutline(sx, sy, spec, true))
        }
        for (const [fill, d] of lit) out.push({ fill, d, shade: false })
        for (const [fill, d] of shaded) out.push({ fill, d, shade: true })
      }
      const paths = Array.from(target.querySelectorAll<SVGPathElement>('.apexmaps-spike-batch'))
      out.forEach((entry, i) => {
        let path = paths[i]
        if (!path) {
          path = svg('path', {
            class: 'apexmaps-spike-batch',
            'aria-hidden': 'true',
          }) as SVGPathElement
          target.appendChild(path)
        }
        path.setAttribute('d', entry.d)
        path.setAttribute('fill', entry.fill)
        if (entry.shade) path.setAttribute('stroke', 'none')
        else path.removeAttribute('stroke')
      })
      for (const path of paths.slice(out.length)) path.remove()
    }
    paint(
      far,
      spikes.filter((s) => s.far),
    )
    paint(
      near,
      spikes.filter((s) => !s.far),
    )
  }

  private clearSpikeElements(seriesId: string): void {
    for (const [key, el] of this.spikesByKey) {
      if (!key.startsWith(`${seriesId}:`)) continue
      remove(el)
      this.spikesByKey.delete(key)
      this.spikeWorld.delete(key)
    }
  }

  /** A spike's group, for hover and selection styling. */
  spikeFor(seriesId: string, key: string | number): SVGGElement | undefined {
    return this.spikesByKey.get(`${seriesId}:${key}`)
  }

  /**
   * Draw (or update) feature fills.
   *
   * Paths are keyed and reused across renders so a data update tweens fills
   * instead of tearing down the DOM, which is what makes `updateSeries` feel like
   * a chart update rather than a page reload.
   *
   * `paint` is the licensed path: a pattern or an image instead of the flat fill.
   * The flat colour is still written, to `data-fill`, because a paint is a
   * document reference and the places that need to *reason* about the colour
   * (darkening on hover, seeding a drilldown) cannot read one out of `url(#id)`.
   *
   * `shapeFor` replaces the outline with a shape of the series' own, which is how
   * a pixel map draws a region as its dots. The region is still one path, so
   * everything that addresses a feature by its element keeps working, and its
   * real outline is drawn underneath as an invisible hit target: without it the
   * gaps between dots belong to nothing, and a pointer moving across a country
   * would leave it and re-enter it at every gap.
   */
  drawFeatures({
    features,
    fill,
    paint,
    shapeFor,
    stroke = {},
    opacity = 1,
    seriesId = 's0',
  }: {
    features: NormalizedFeature[]
    fill: (feature: NormalizedFeature) => string
    paint?: (feature: NormalizedFeature) => FeaturePaint | null
    shapeFor?: (feature: NormalizedFeature) => string | null
    stroke?: StrokeOptions
    opacity?: number
    seriesId?: string
  }): void {
    if (!this.marksLayer) return
    const group = this.ensureGroup(this.marksLayer, seriesId, 'apexmaps-series')
    const seen = new Set<string>()
    const paintsSeen = new Set<string>()

    for (const feature of features) {
      const outline = this.viewport.pathFor(feature)
      const d = shapeFor ? shapeFor(feature) : outline
      if (!d) continue

      const key = `${seriesId}:${feature.key || feature.index}`
      seen.add(key)

      if (shapeFor && outline) {
        const hitKey = `${seriesId}:hit:${feature.key || feature.index}`
        seen.add(hitKey)
        let hit = this.pathsByKey.get(hitKey)
        if (!hit) {
          hit = svg('path', {
            class: 'apexmaps-feature-hit',
            fill: 'transparent',
            stroke: 'none',
            dataset: {
              key: feature.key,
              index: feature.index,
              item: feature.index,
              series: seriesId,
            },
          })
          this.pathsByKey.set(hitKey, hit)
          // Under every dot in the series, not just under its own: a dot that
          // overhangs its border onto a neighbour's outline should still answer
          // as its own region.
          group.insertBefore(hit, group.firstChild)
        }
        hit.setAttribute('d', outline)
        hit.setAttribute('data-index', String(feature.index))
        hit.setAttribute('data-item', String(feature.index))
      }

      let path = this.pathsByKey.get(key)

      if (!path) {
        path = svg('path', {
          class: 'apexmaps-feature',
          dataset: {
            key: feature.key,
            index: feature.index,
            item: feature.index,
            series: seriesId,
          },
        })
        this.pathsByKey.set(key, path)
        group.appendChild(path)
      }
      // Written every pass, as `drawBins` does: a path is reused by key, and the
      // same key sits at a different index once the geometry changes order (a
      // hex layout toggle, a switch to another resolution of the same map). Left
      // at the creation-time value, every event resolved through `data-item`
      // would answer for whichever feature now holds the old index.
      path.setAttribute('data-index', String(feature.index))
      path.setAttribute('data-item', String(feature.index))

      const color = fill(feature)
      const spec = paint?.(feature) ?? null
      const ref = spec
        ? (this.paints?.resolve(spec, {
            seriesId,
            bounds: spec.kind === 'image' ? this.viewport.measure(feature.geometry) : null,
            seen: paintsSeen,
          }) ?? null)
        : null

      path.setAttribute('d', d)
      // Toggled every pass rather than set once: a series that changes type
      // under the same id keeps its elements, because both kinds draw features.
      path.classList.toggle('apexmaps-pixels', !!shapeFor)
      path.setAttribute('fill', ref ?? color)
      if (ref) {
        path.setAttribute('data-paint', ref)
        path.setAttribute('data-fill', color)
      } else {
        path.removeAttribute('data-paint')
        path.removeAttribute('data-fill')
      }
      path.setAttribute('stroke', stroke.color || 'none')
      path.setAttribute('stroke-width', String(stroke.width ?? 0.5))
      path.setAttribute('vector-effect', 'non-scaling-stroke')
      if (opacity !== 1) path.setAttribute('opacity', String(opacity))
    }

    this.prune(this.pathsByKey, seriesId, seen)
    // Unconditional: a series that *stops* painting has to have its defs cleared,
    // and that is exactly the pass where `paint` is absent.
    this.paints?.pruneSeries(seriesId, paintsSeen)
  }

  /**
   * Draw (or update) a pixel map's columns, in a group of their own after the
   * series' region paths.
   *
   * One path per lattice row, region and face, so the back-to-front order the
   * series worked out is the document order, and the faces answer the pointer:
   * each carries its region's `data-series`, `data-item` and `data-key`, so a
   * tall column standing in front of another region names itself, which is what
   * the reader sees. A layer the pointer passed through would hand the event to
   * the outline behind it, and the tooltip would name a region that is hidden.
   *
   * Faces are reused by key, so a data update rewrites their geometry and fill
   * in place. The order only changes when a face appears or goes (a region
   * rising from the ground, or falling back to it), and only then is the layer
   * put back in order.
   *
   * An empty list removes the layer, which is how a series drops its height.
   *
   * On a globe the faces are radial spikes, and the order changes as the globe
   * turns, so the layer is put back in order whenever it differs. The spikes
   * behind the globe (`far`) go in a group of their own at the start of the
   * layer, clipped to the outside of `disc`: a pixel globe has no opaque disc
   * to hide them behind, so without the clip the hidden part of each would be
   * drawn across the globe's face, between the dots.
   */
  drawColumns({
    faces,
    seriesId,
    disc = null,
  }: {
    faces: ColumnFaceSpec[]
    seriesId: string
    disc?: DiscSpec | null
  }): void {
    if (!this.marksLayer) return
    const prefix = `${seriesId}:`
    for (const key of this.columnsByFeature.keys()) {
      if (key.startsWith(prefix)) this.columnsByFeature.delete(key)
    }
    const series = this.marksLayer.querySelector<SVGGElement>(`g[data-series="${seriesId}"]`)
    let layer = series?.querySelector<SVGGElement>(':scope > g.apexmaps-columns') ?? null
    if (!faces.length || !series) {
      this.clearColumns(seriesId)
      remove(layer)
      return
    }
    if (!layer) layer = svg('g', { class: 'apexmaps-columns' }) as SVGGElement

    const seen = new Set<string>()
    const ordered: SVGPathElement[] = []
    const behind: SVGPathElement[] = []
    let changed = false
    for (const spec of faces) {
      const key = `${seriesId}:col:${spec.key}`
      seen.add(key)
      let path = this.columnsByKey.get(key)
      if (!path) {
        path = svg('path', {
          class: 'apexmaps-column',
          dataset: {
            key: spec.featureKey,
            item: spec.item,
            index: spec.item,
            series: seriesId,
            row: spec.row,
          },
        })
        this.columnsByKey.set(key, path)
        changed = true
      }
      // Written every pass, as for the region paths: a face keeps its key when
      // the geometry changes order, and a stale index names the wrong region.
      path.setAttribute('data-item', String(spec.item))
      path.setAttribute('data-index', String(spec.item))
      path.setAttribute('d', spec.d)
      path.setAttribute('fill', spec.fill)
      // What hover darkens from and returns to, read off the face itself.
      path.setAttribute('data-fill', spec.fill)
      if (spec.stroke) {
        path.setAttribute('stroke', spec.stroke)
        path.setAttribute('stroke-width', '0.6')
        path.setAttribute('stroke-linejoin', 'round')
        path.setAttribute('vector-effect', 'non-scaling-stroke')
      } else {
        path.removeAttribute('stroke')
      }
      ;(spec.far ? behind : ordered).push(path)
      const byFeature = `${prefix}${spec.featureKey}`
      const list = this.columnsByFeature.get(byFeature)
      if (list) list.push(path)
      else this.columnsByFeature.set(byFeature, [path])
    }
    for (const [key, el] of this.columnsByKey) {
      if (!key.startsWith(prefix) || seen.has(key)) continue
      remove(el)
      this.columnsByKey.delete(key)
      changed = true
    }
    let farGroup = layer.querySelector<SVGGElement>(':scope > g.apexmaps-columns-far')
    if (behind.length || (disc && farGroup)) {
      if (!farGroup) {
        farGroup = svg('g', { class: 'apexmaps-columns-far' }) as SVGGElement
        changed = true
      }
      if (disc) farGroup.setAttribute('clip-path', `url(#${this.placeColumnClip(seriesId, disc)})`)
      reorder(farGroup, behind)
    } else if (farGroup) {
      remove(farGroup)
      farGroup = null
      changed = true
    }
    const wanted: Element[] = farGroup ? [farGroup, ...ordered] : ordered
    if (changed) for (const el of wanted) layer.appendChild(el)
    else reorder(layer, wanted)
    // Last in the series group every pass: a region path created by a later
    // update is appended to the group and would otherwise paint over the columns.
    if (series.lastElementChild !== layer) series.appendChild(layer)
  }

  /**
   * Write the clip outside a pixel globe's disc, in world space like the
   * spikes it clips: a turn keeps the projection's scale and translate, so it
   * only moves when the map is refitted. Returns its id.
   */
  private placeColumnClip(seriesId: string, disc: DiscSpec): string {
    const id = `apexmaps-column-clip-${this.uid}-${seriesId}`
    let clip = this.columnClips.get(seriesId)
    if (!clip && this.defs) {
      clip = svg('clipPath', { id, clipPathUnits: 'userSpaceOnUse' }) as SVGClipPathElement
      clip.appendChild(svg('path', { 'clip-rule': 'evenodd' }))
      this.defs.appendChild(clip)
      this.columnClips.set(seriesId, clip)
    }
    const w = this.viewport.width || 1000
    const h = this.viewport.height || 1000
    clip?.firstElementChild?.setAttribute('d', outsideDisc(disc.cx, disc.cy, disc.r, w, h))
    return id
  }

  /**
   * Rewrite the outlines of faces already drawn, and nothing else: one frame of
   * a grow or a tween. Fill, order and identity are left alone, so a frame costs
   * one attribute per face and a hovered face keeps its tint.
   *
   * Returns false, having written nothing, when a face in the list is not on
   * the map; the caller draws the frame with `drawColumns` instead.
   */
  moveColumns({ faces, seriesId }: { faces: ColumnFaceSpec[]; seriesId: string }): boolean {
    const paths: SVGPathElement[] = []
    for (const spec of faces) {
      const path = this.columnsByKey.get(`${seriesId}:col:${spec.key}`)
      if (!path) return false
      paths.push(path)
    }
    for (let i = 0; i < faces.length; i++) paths[i].setAttribute('d', faces[i].d)
    return true
  }

  /**
   * Draw a hovered or focused region's columns raised, in a group above every
   * series, or take them down with an empty list.
   *
   * A copy rather than the faces themselves moved: the originals stay where
   * they are as the pointer's targets, and the copy lets the pointer through
   * (see `.apexmaps-column-lift`), so the raised block can never take the hover
   * from the region it belongs to and hand it to whatever it now covers.
   *
   * @param lift How far the block is raised, in world units, which is where
   *   the stylesheet's short rise starts from.
   * @param rise Play that rise. Off when the map is not animating, so the
   *   block is simply there, and off when a frame of a tween redraws a block
   *   already up, which would otherwise play it again.
   */
  drawColumnLift({
    faces,
    lift = 0,
    rise = false,
  }: {
    faces: readonly ColumnFaceSpec[]
    lift?: number
    rise?: boolean
  }): void {
    const previous = this.marksLayer?.querySelector(':scope > g.apexmaps-column-lift') ?? null
    if (!faces.length || !this.marksLayer) {
      remove(previous)
      return
    }
    const group = svg('g', {
      class: rise && !previous ? 'apexmaps-column-lift is-rising' : 'apexmaps-column-lift',
      'aria-hidden': 'true',
    })
    group.style.setProperty('--apexmaps-lift', `${lift}px`)
    for (const spec of faces) {
      const path = svg('path', { d: spec.d, fill: spec.fill })
      if (spec.stroke) {
        path.setAttribute('stroke', spec.stroke)
        path.setAttribute('stroke-width', '0.6')
        path.setAttribute('stroke-linejoin', 'round')
        path.setAttribute('vector-effect', 'non-scaling-stroke')
      }
      group.appendChild(path)
    }
    if (previous) previous.replaceWith(group)
    else this.marksLayer.appendChild(group)
  }

  /** The faces of a region's columns, for hover. Empty when it has none. */
  columnsFor(seriesId: string, key: string | number): readonly SVGPathElement[] {
    return this.columnsByFeature.get(`${seriesId}:${key}`) ?? []
  }

  private clearColumns(seriesId: string): void {
    remove(this.columnClips.get(seriesId) ?? null)
    this.columnClips.delete(seriesId)
    const prefix = `${seriesId}:`
    for (const [key, el] of this.columnsByKey) {
      if (!key.startsWith(prefix)) continue
      remove(el)
      this.columnsByKey.delete(key)
    }
    for (const key of this.columnsByFeature.keys()) {
      if (key.startsWith(prefix)) this.columnsByFeature.delete(key)
    }
  }

  /**
   * Draw (or update) hexbin cells: world-space filled polygons with an explicit
   * outline.
   *
   * Close to `drawFeatures` and deliberately not folded into it. That one starts
   * from a `NormalizedFeature` and asks the viewport to project it, which is the
   * whole of what it does; a bin has no feature and no geometry to project,
   * because its outline was computed in world space from a lattice. The shared
   * part is four `setAttribute` calls.
   */
  drawBins({
    bins,
    stroke = {},
    opacity = 1,
    seriesId = 'h0',
  }: {
    bins: BinSpec[]
    stroke?: StrokeOptions
    opacity?: number
    seriesId?: string
  }): void {
    if (!this.marksLayer) return
    const group = this.ensureGroup(this.marksLayer, seriesId, 'apexmaps-series')
    const seen = new Set<string>()

    for (const spec of bins) {
      const key = `${seriesId}:${spec.key}`
      seen.add(key)

      let path = this.pathsByKey.get(key)
      if (!path) {
        path = svg('path', {
          class: 'apexmaps-bin',
          dataset: { key: spec.key, item: spec.item, series: seriesId },
        })
        this.pathsByKey.set(key, path)
        group.appendChild(path)
      }

      path.setAttribute('d', spec.d)
      path.setAttribute('fill', spec.fill)
      // Written every pass: a cell keeps its lattice key across a redraw, so the
      // element is reused and a stale index would resolve events to the wrong bin.
      path.setAttribute('data-item', String(spec.item))
      path.setAttribute('stroke', stroke.color || 'none')
      path.setAttribute('stroke-width', String(stroke.width ?? 0))
      path.setAttribute('vector-effect', 'non-scaling-stroke')
      if (opacity !== 1) path.setAttribute('opacity', String(opacity))
    }

    this.prune(this.pathsByKey, seriesId, seen)
  }

  /**
   * Draw (or update) world-space line marks, such as arcs and routes.
   *
   * Thin lines get an invisible wider companion path so they can actually be
   * hovered: a 1px flight line is effectively unpointable otherwise, and widening
   * the visible stroke to compensate would misrepresent the value it encodes.
   */
  drawPaths({
    paths,
    seriesId = 'p0',
    hitWidth = MIN_HIT_WIDTH,
    markClass = 'apexmaps-arc',
    animateFlow = true,
  }: {
    paths: PathSpec[]
    seriesId?: string
    hitWidth?: number
    /** CSS class per mark; the hit companion gets `${markClass}-hit`. */
    markClass?: string
    /**
     * Whether a flow's beads travel. False still paints them, spaced along the
     * route: a dotted route reads as a route, which is a better answer under
     * reduced motion than a route that lost its marks.
     */
    animateFlow?: boolean
  }): void {
    if (!this.marksLayer) return
    const group = this.ensureGroup(
      this.marksLayer,
      seriesId,
      'apexmaps-series apexmaps-series--paths',
    )
    const seen = new Set<string>()

    for (const spec of paths) {
      if (!spec.d) continue

      const hitKey = `${seriesId}:hit:${spec.key}`
      const key = `${seriesId}:${spec.key}`

      if (spec.width < hitWidth) {
        seen.add(hitKey)
        let hit = this.pathsByKey.get(hitKey)
        if (!hit) {
          hit = svg('path', {
            class: `${markClass}-hit`,
            fill: 'none',
            stroke: 'transparent',
            'stroke-linecap': 'round',
            'pointer-events': 'stroke',
            dataset: { key: spec.key, item: spec.item, series: seriesId },
          })
          this.pathsByKey.set(hitKey, hit)
          group.appendChild(hit)
        }
        hit.setAttribute('d', spec.d)
        // Every pass, not only at creation: a route keeps its key when the rows
        // are reordered, and the hit path is what the pointer lands on.
        hit.setAttribute('data-item', String(spec.item))
        hit.setAttribute('stroke-width', String(hitWidth))
        hit.setAttribute('vector-effect', 'non-scaling-stroke')
      }

      seen.add(key)
      let path = this.pathsByKey.get(key)
      if (!path) {
        path = svg('path', {
          class: markClass,
          fill: 'none',
          'stroke-linecap': 'round',
          // Pointer events live on the hit path when there is one.
          'pointer-events': 'stroke',
          dataset: { key: spec.key, item: spec.item, series: seriesId },
        })
        this.pathsByKey.set(key, path)
        group.appendChild(path)
      }

      path.setAttribute('d', spec.d)
      path.setAttribute('data-item', String(spec.item))
      path.setAttribute('stroke', spec.stroke)
      path.setAttribute('stroke-width', String(spec.width))
      path.setAttribute('vector-effect', 'non-scaling-stroke')
      if (spec.opacity != null && spec.opacity !== 1)
        path.setAttribute('opacity', String(spec.opacity))
      if (spec.dashArray) path.setAttribute('stroke-dasharray', spec.dashArray)
    }

    this.drawFlow(group, paths, seriesId, seen, animateFlow)
    this.prune(this.pathsByKey, seriesId, seen)
  }

  /**
   * The travelling beads, one dashed companion path per route.
   *
   * They go in a group of their own, after the routes, for two reasons. Every
   * bead then sits above every route, rather than being cut by whichever route
   * happened to be drawn later, and the only content on the map that repaints
   * every frame is isolated in its own paint chunk from the geometry that never
   * moves.
   */
  private drawFlow(
    group: SVGGElement,
    paths: PathSpec[],
    seriesId: string,
    seen: Set<string>,
    animate: boolean,
  ): void {
    const flows = paths.filter((spec) => spec.d && spec.flow)
    let flowGroup = group.querySelector<SVGGElement>('g.apexmaps-series--flow')

    // Rebuilt rather than merged: a route that lost its flow, or the series that
    // lost every route, must not leave an entry behind for the camera to keep
    // rescaling.
    for (const key of this.flowByKey.keys()) {
      if (key.startsWith(`${seriesId}:`)) this.flowByKey.delete(key)
    }

    // Flow turned off by an update. The beads themselves are pruned by key like
    // any other companion mark, because they never entered `seen`; this is the
    // group they lived in, which nothing else would collect.
    if (!flows.length) {
      remove(flowGroup)
      return
    }

    if (!flowGroup) {
      flowGroup = svg('g', { class: 'apexmaps-series--flow' })
      group.appendChild(flowGroup)
    }

    for (const spec of flows) {
      const flow = spec.flow!
      const key = `${seriesId}:flow:${spec.key}`
      seen.add(key)

      let path = this.pathsByKey.get(key) as SVGPathElement | undefined
      if (!path) {
        path = svg('path', {
          class: 'apexmaps-flow',
          fill: 'none',
          'stroke-linecap': 'round',
          // A bead is decoration over a route that is already hoverable, and one
          // that swallowed the pointer would make the route under it harder to
          // hit than it was before flow was turned on.
          'pointer-events': 'none',
        })
        this.pathsByKey.set(key, path)
        flowGroup.appendChild(path)
      }

      this.flowByKey.set(key, flow)
      setAttrs(path, {
        d: spec.d,
        stroke: flow.color,
        // The width and the dash pattern are written by `applyFlowScale` below,
        // which is the only place that knows where the camera is.
        'vector-effect': 'non-scaling-stroke',
      })
      // Written or removed rather than skipped when it is 1: `setAttrs` treats a
      // null as "leave alone", which would strand yesterday's 0.4 on a bead the
      // caller has since asked for at full strength.
      if (flow.opacity === 1) path.removeAttribute('opacity')
      else path.setAttribute('opacity', String(flow.opacity))

      // Every number the animation runs on is written by `applyFlowScale`, which
      // is the only place that knows where the camera is. All that is decided here
      // is whether it runs at all.
      path.classList.toggle('apexmaps-flow--moving', animate && flow.duration > 0)
    }

    // Kept last: a route added by a later update is appended to the series group,
    // which would otherwise put it over the beads.
    group.appendChild(flowGroup)
    this.applyFlowScale(true)
  }

  /**
   * Size and space the beads for where the camera is.
   *
   * Beads are anchored to the ground rather than to the screen, so a bead stays
   * over the same stretch of route as the reader zooms, and the number of them on
   * a route stays what it was set to be. Holding the spacing constant in screen
   * pixels instead means the count grows with the zoom, and a route that read as
   * five beads at the opening view is a dotted line at 3x, which is the whole
   * reason this exists.
   *
   * Everything is written in screen pixels, against `non-scaling-stroke`, rather
   * than left in world units for the camera transform to scale: expressing it in
   * world units would scale the bead's width by the same factor as its spacing,
   * and those two want different laws. See `MAX_BEAD_GROWTH`.
   *
   * The pace does not follow the camera. Apparent speed is the travel over the
   * cycle, and the travel is one period, so stretching the cycle by exactly what
   * the period grew by cancels the zoom out of it: `speed` is screen pixels per
   * second at every zoom, in both directions, and the two bounds above change what
   * the flow looks like rather than how fast it goes.
   *
   * That is not the physically honest reading, which is that something moving over
   * the ground appears faster as the reader comes closer, and the honest version is
   * what this used to do up to a bound of twice. It reads badly, because a pace that
   * tracks the zoom has to stop tracking it somewhere: the beads accelerate to the
   * bound, flatten out, and then, as the spacing goes on spreading past where the
   * pace stopped, thin out into something a reader sees as slowing down again. Three
   * regimes over a zoom range a reader crosses in one gesture. A flow is a direction
   * marker rather than a vehicle, so it is worth more that it reads as one pace than
   * that it reads as physics.
   *
   * The cost is that the beads cover less ground per second the further in the
   * reader goes, which nobody has a reference for, and that they pass any given
   * point less often, which is bounded by `MAX_SPACING_GROWTH` along with the
   * spacing itself.
   *
   * The factor is the camera's zoom, with nothing subtracted, because `view.fit`
   * fits the *projection* and never moves the camera: `k` is already the zoom
   * relative to the view the map opened at, whatever that view was framed on. A
   * flow's screen-pixel options therefore mean what they say in the opening view of
   * a map fitted to one country as much as one fitted to the world.
   *
   * @param force Write even when the camera has not moved, for newly drawn paths.
   */
  private applyFlowScale(force = false): void {
    if (!this.flowByKey.size) return

    const factor = this.viewport.camera.k || 1
    // A pan changes no zoom, and a pan is the common gesture: below this the whole
    // pass is one comparison per frame.
    if (!force && Math.abs(factor - this.flowFactor) < 1e-4) return
    this.flowFactor = factor

    // Read before write, in one pass each: asking a browser where an animation is
    // flushes pending style, so interleaving the two would make it resolve style
    // once per bead instead of once for the pass.
    const phases = this.readFlowPhases()

    for (const [key, flow] of this.flowByKey) {
      const path = this.pathsByKey.get(key)
      if (!path) continue

      const scale = flow.scale === 'screen' ? 1 : factor
      const spread = Math.min(scale, MAX_SPACING_GROWTH)
      const dash = flow.dash * spread
      const gap = flow.gap * spread
      path.setAttribute('stroke-dasharray', `${dash} ${gap}`)
      path.setAttribute('stroke-width', String(flow.width * Math.min(scale, MAX_BEAD_GROWTH)))
      // The keyframe travels by one period, and the period just changed.
      path.style.setProperty('--apexmaps-flow-travel', `${dash + gap}px`)

      // The cycle stretches by exactly what the period did, which is what holds the
      // pace. See the note above for why it is held rather than allowed to rise.
      const duration = flow.duration * spread
      const phase = phases.get(key)
      path.style.setProperty('--apexmaps-flow-duration', `${duration}s`)
      path.style.setProperty(
        '--apexmaps-flow-delay',
        // Nothing to carry over: the calibrated stagger, stretched with the cycle so
        // the routes keep the relative phase they were given rather than drifting
        // into one synchronised pulse.
        `${phase === undefined ? flow.delay * spread : phase.elapsed - phase.progress * duration}s`,
      )
    }
  }

  /**
   * Where every travelling bead currently is in its cycle, keyed as `flowByKey`.
   *
   * Rewriting `animation-duration` does not move a running CSS animation to the
   * matching point in the new cycle. Local time is fixed by the start time, and
   * progress is local time over duration, so a route that has been travelling for a
   * minute lands on an arbitrary point of the pattern the moment the cycle changes
   * length. A zoom rewrites the cycle on every frame of the gesture, so the beads
   * scatter for as long as it lasts instead of flowing, and the longer the page has
   * been open the further each jump throws them.
   *
   * So the phase is read here and put back as a compensating delay: local time is
   * `now - start - delay`, and progress is that over the duration, which makes
   * `elapsed - progress * duration` the delay that resumes the cycle where the
   * reader was watching it. It is arithmetic on the animation's own clock rather
   * than state of ours, so a dropped frame or a paused tab cannot desynchronise it.
   *
   * Web Animations is the only way to ask a browser where a CSS animation is. Where
   * it is missing (jsdom, SSR) nothing is animating in the first place, and the
   * absence of a key means "use the calibrated stagger" rather than "phase zero".
   */
  private readFlowPhases(): Map<string, { progress: number; elapsed: number }> {
    const phases = new Map<string, { progress: number; elapsed: number }>()
    for (const key of this.flowByKey.keys()) {
      const path = this.pathsByKey.get(key)
      // Beads that are not travelling have no phase to keep, and this is what says
      // so for all three ways of stopping them: reduced motion, animations off, and
      // a route count past the flow budget.
      if (!path?.classList.contains('apexmaps-flow--moving')) continue
      if (typeof path.getAnimations !== 'function') continue
      // By name, not by index: a transition on the same element is an animation too.
      const travel = path
        .getAnimations()
        .find((a): a is CSSAnimation => (a as CSSAnimation).animationName === 'apexmaps-flow')
      const progress = travel?.effect?.getComputedTiming().progress
      const now = travel?.timeline?.currentTime
      const start = travel?.startTime
      // A bead whose animation was created in this same frame has no start time yet,
      // which is the newly drawn case, and it wants the calibrated stagger anyway.
      if (progress == null || typeof now !== 'number' || typeof start !== 'number') continue
      phases.set(key, { progress, elapsed: (now - start) / 1000 })
    }
    return phases
  }

  /**
   * Draw (or update) screen-space symbols.
   *
   * Order matters and is the caller's responsibility: the series sorts largest
   * first so small bubbles end up on top and stay clickable.
   */
  drawSymbols({ symbols, seriesId = 'b0' }: { symbols: SymbolSpec[]; seriesId?: string }): void {
    if (!this.symbolLayer) return
    const group = this.ensureGroup(this.symbolLayer, seriesId, 'apexmaps-symbols')
    const seen = new Set<string>()

    for (const spec of symbols) {
      const key = `${seriesId}:${spec.key}`
      seen.add(key)

      let circle = this.symbolsByKey.get(key)
      if (!circle) {
        circle = svg('circle', {
          class: 'apexmaps-bubble',
          dataset: { key: spec.key, item: spec.item, series: seriesId },
        })
        this.symbolsByKey.set(key, circle)
        group.appendChild(circle)
      }

      const [sx, sy] = this.viewport.worldToScreen(spec.world)
      this.symbolWorld.set(key, spec.world)

      // Every pass, not only at creation: a bubble series is sorted by size, so
      // an update that changes the values reorders the rows under the same keys.
      circle.setAttribute('data-item', String(spec.item))
      circle.setAttribute('cx', String(sx))
      circle.setAttribute('cy', String(sy))
      circle.setAttribute('r', String(spec.radius))
      circle.setAttribute('fill', spec.fill)
      circle.setAttribute('stroke', spec.stroke?.color ?? 'none')
      circle.setAttribute('stroke-width', String(spec.stroke?.width ?? 0))
      circle.setAttribute('opacity', String(spec.opacity ?? 1))
    }

    for (const [key, el] of this.symbolsByKey) {
      if (key.startsWith(`${seriesId}:`) && !seen.has(key)) {
        remove(el)
        this.symbolsByKey.delete(key)
        this.symbolWorld.delete(key)
      }
    }
  }

  /**
   * Draw (or update) shaped screen-space marks: markers and point clusters.
   *
   * Each mark is a group holding its shape, an optional label, and an invisible
   * hit circle. The hit circle exists because a 10px star has perhaps 30 square
   * pixels of actual ink, and a reader should not have to hit the ink.
   */
  drawMarks({ marks, seriesId = 'm0' }: { marks: MarkSpec[]; seriesId?: string }): void {
    if (!this.symbolLayer) return
    const group = this.ensureGroup(this.symbolLayer, seriesId, 'apexmaps-marks')
    const seen = new Set<string>()

    for (const spec of marks) {
      const key = `${seriesId}:${spec.key}`
      seen.add(key)

      let mark = this.marksByKey.get(key)
      if (!mark) {
        mark = svg('g', { class: 'apexmaps-mark' }) as SVGGElement
        this.marksByKey.set(key, mark)
        group.appendChild(mark)
      }

      // The dataset lives on the group; hit resolution walks up from whichever
      // child the pointer actually landed on.
      mark.setAttribute('data-key', String(spec.key))
      mark.setAttribute('data-item', String(spec.item))
      mark.setAttribute('data-series', seriesId)
      if (spec.cluster >= 0) mark.setAttribute('data-cluster', String(spec.cluster))
      else mark.removeAttribute('data-cluster')
      mark.classList.toggle('apexmaps-cluster', spec.cluster >= 0)

      const [sx, sy] = this.viewport.worldToScreen(spec.world)
      this.markWorld.set(key, spec.world)
      mark.setAttribute('transform', `translate(${sx},${sy})`)
      mark.setAttribute('opacity', String(spec.opacity ?? 1))

      let shape = mark.querySelector<SVGPathElement>('path.apexmaps-mark-shape')
      if (!shape) {
        shape = svg('path', { class: 'apexmaps-mark-shape' }) as SVGPathElement
        mark.appendChild(shape)
      }
      shape.setAttribute('d', spec.d)
      shape.setAttribute('fill', spec.fill)
      shape.setAttribute('stroke', spec.stroke?.color ?? 'none')
      shape.setAttribute('stroke-width', String(spec.stroke?.width ?? 0))

      const hitRadius = spec.hitRadius ?? 0
      let hit = mark.querySelector<SVGCircleElement>('circle.apexmaps-mark-hit')
      if (hitRadius > 0) {
        if (!hit) {
          hit = svg('circle', { class: 'apexmaps-mark-hit', fill: 'transparent', stroke: 'none' })
          mark.appendChild(hit)
        }
        hit.setAttribute('r', String(hitRadius))
        // A pin's ink sits above its anchor, so its hit area has to as well.
        hit.setAttribute('cy', spec.pointAnchored ? String(-hitRadius * 1.6) : '0')
      } else if (hit) {
        remove(hit)
      }

      let text = mark.querySelector<SVGTextElement>('text.apexmaps-mark-label')
      if (spec.label) {
        if (!text) {
          text = svg('text', {
            class: 'apexmaps-mark-label',
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
            'pointer-events': 'none',
          }) as SVGTextElement
          mark.appendChild(text)
        }
        text.textContent = spec.label
        text.setAttribute('font-size', String(spec.labelSize ?? 11))
        if (spec.labelFill) text.setAttribute('fill', spec.labelFill)
      } else if (text) {
        remove(text)
      }
    }

    for (const [key, el] of this.marksByKey) {
      if (key.startsWith(`${seriesId}:`) && !seen.has(key)) {
        remove(el)
        this.marksByKey.delete(key)
        this.markWorld.delete(key)
      }
    }
  }

  markGroupFor(seriesId: string, key: string | number): SVGGElement | undefined {
    return this.marksByKey.get(`${seriesId}:${key}`)
  }

  /**
   * Draw (or clear) the selection box.
   *
   * Lives in the overlay layer, in screen space: a box drawn in world space would
   * follow the map if the camera moved under it, which is not what a reader
   * dragging a box on their screen means. `null` removes it.
   */
  drawSelectBox(box: [[number, number], [number, number]] | null): void {
    if (!this.overlayLayer) return
    const existing = this.overlayLayer.querySelector<SVGRectElement>('rect.apexmaps-select-box')
    if (!box) {
      remove(existing)
      return
    }

    const rect = existing ?? (svg('rect', { class: 'apexmaps-select-box' }) as SVGRectElement)
    if (!existing) this.overlayLayer.appendChild(rect)
    setAttrs(rect, {
      x: box[0][0],
      y: box[0][1],
      width: Math.max(0, box[1][0] - box[0][0]),
      height: Math.max(0, box[1][1] - box[0][1]),
    })
  }

  drawBasePath(d: string, attrs: Record<string, string | number>, className: string): void {
    if (!this.baseLayer || !d) return
    let path = this.baseLayer.querySelector(`.${className}`)
    if (!path) {
      path = svg('path', { class: className })
      this.baseLayer.appendChild(path)
    }
    setAttrs(path, { d, 'vector-effect': 'non-scaling-stroke', ...attrs })
  }

  clearBasePath(className: string): void {
    if (!this.baseLayer) return
    remove(this.baseLayer.querySelector(`.${className}`))
  }

  /** The rendered element for a mark, for hover and selection styling. */
  pathFor(seriesId: string, key: string | number): SVGPathElement | undefined {
    return this.pathsByKey.get(`${seriesId}:${key}`)
  }

  symbolFor(seriesId: string, key: string | number): SVGCircleElement | undefined {
    return this.symbolsByKey.get(`${seriesId}:${key}`)
  }

  markFor(seriesId: string, key: string | number): SVGElement | undefined {
    return (
      this.pathFor(seriesId, key) ??
      this.symbolFor(seriesId, key) ??
      this.markGroupFor(seriesId, key) ??
      this.spikeFor(seriesId, key)
    )
  }

  /**
   * Every drawn region shape, by the key it joins on.
   *
   * Keyed by region rather than by `seriesId:key` because the caller is matching
   * the same region across two different geometries, where the series ids need
   * not survive. A region drawn by more than one choropleth resolves to whichever
   * came last, which is the one on top and so the one the reader sees change.
   */
  featureMarks(): Map<string, SVGPathElement> {
    const found = new Map<string, SVGPathElement>()
    for (const el of this.pathsByKey.values()) {
      if (!el.classList.contains('apexmaps-feature')) continue
      // A region drawn as two hundred dots has no outline to walk into a cell
      // and out again, so a layout morph leaves it to change in one step.
      if (el.classList.contains('apexmaps-pixels')) continue
      const key = el.getAttribute('data-key')
      if (key) found.set(key, el as SVGPathElement)
    }
    return found
  }

  overlay(): SVGGElement | null {
    return this.overlayLayer
  }

  /** World space, above the marks: where annotation areas are drawn. */
  regions(): SVGGElement | null {
    return this.regionLayer
  }

  clearOverlay(): void {
    if (this.overlayLayer) empty(this.overlayLayer)
  }

  /** Remove every mark belonging to a series, e.g. when its type changes. */
  clearSeries(seriesId: string): void {
    this.clearColumns(seriesId)
    for (const [key, el] of this.pathsByKey) {
      if (key.startsWith(`${seriesId}:`)) {
        remove(el)
        this.pathsByKey.delete(key)
        this.flowByKey.delete(key)
      }
    }
    for (const [key, el] of this.symbolsByKey) {
      if (key.startsWith(`${seriesId}:`)) {
        remove(el)
        this.symbolsByKey.delete(key)
        this.symbolWorld.delete(key)
      }
    }
    for (const [key, el] of this.marksByKey) {
      if (key.startsWith(`${seriesId}:`)) {
        remove(el)
        this.marksByKey.delete(key)
        this.markWorld.delete(key)
      }
    }
    this.clearSpikeElements(seriesId)
    this.spikeBatches.delete(seriesId)
    this.spikeDiscs.delete(seriesId)
    remove(this.defs?.querySelector(`#${this.spikeClipId(seriesId)}`) ?? null)
    remove(this.columnClips.get(seriesId) ?? null)
    this.columnClips.delete(seriesId)
    remove(this.marksLayer?.querySelector(`g[data-series="${seriesId}"]`) ?? null)
    remove(this.symbolLayer?.querySelector(`g[data-series="${seriesId}"]`) ?? null)
    this.paints?.clearSeries(seriesId)
  }

  destroy(): void {
    this.paints?.clear()
    this.paints = null
    remove(this.root)
    this.root = null
    this.world = null
    this.baseLayer = null
    this.marksLayer = null
    this.regionLayer = null
    this.symbolLayer = null
    this.overlayLayer = null
    this.defs = null
    this.pathsByKey.clear()
    this.columnsByKey.clear()
    this.columnsByFeature.clear()
    this.flowByKey.clear()
    this.symbolsByKey.clear()
    this.symbolWorld.clear()
    this.marksByKey.clear()
    this.markWorld.clear()
    this.spikesByKey.clear()
    this.spikeWorld.clear()
    this.spikeBatches.clear()
    this.spikeDiscs.clear()
    this.columnClips.clear()
  }

  private ensureGroup(parent: SVGGElement, seriesId: string, className: string): SVGGElement {
    let group = parent.querySelector<SVGGElement>(`g[data-series="${seriesId}"]`)
    if (!group) {
      group = svg('g', { class: className, dataset: { series: seriesId } })
      parent.appendChild(group)
    }
    return group
  }

  /**
   * Drop marks whose data disappeared, e.g. after a filter or a reload.
   *
   * Companion marks (an arc's invisible hit path) are pruned by the same rule:
   * their keys enter `seen` alongside their primary mark, so a surviving arc
   * keeps its hit path and a removed arc loses both. Exempting them instead
   * leaves a transparent, still-hoverable path whose stale item index resolves
   * to a different arc's data.
   */
  private prune(store: Map<string, SVGElement>, seriesId: string, seen: Set<string>): void {
    for (const [key, el] of store) {
      if (!key.startsWith(`${seriesId}:`)) continue
      if (seen.has(key)) continue
      remove(el)
      store.delete(key)
    }
  }
}

/** Two decimals: a spike is a few pixels across, and more digits are bytes. */
function round2(v: number): number {
  return Math.round(v * 100) / 100
}

/**
 * A spike's outline at `(x, y)`: the whole triangle, base corners and tip, or
 * with `half` its right-hand half, from the middle of the base.
 */
function spikeOutline(x: number, y: number, spec: SpikeSpec, half: boolean): string {
  const [tx, ty] = spec.tip
  const [px, py] = spec.side
  const start = half ? `M${round2(x)},${round2(y)}` : `M${round2(x - px)},${round2(y - py)}`
  return `${start}L${round2(x + tx)},${round2(y + ty)}L${round2(x + px)},${round2(y + py)}Z`
}

/**
 * Everything but a circle: a rectangle three plot sizes across, with the disc
 * cut out of it under the even-odd rule, so a clip to it keeps what stands
 * past the limb and drops what lies over the globe's face.
 */
function outsideDisc(cx: number, cy: number, r: number, w: number, h: number): string {
  const c = (v: number) => round2(v)
  return (
    `M${-w},${-h}H${2 * w}V${2 * h}H${-w}Z` +
    `M${c(cx - r)},${c(cy)}A${c(r)},${c(r)} 0 1,0 ${c(cx + r)},${c(cy)}` +
    `A${c(r)},${c(r)} 0 1,0 ${c(cx - r)},${c(cy)}Z`
  )
}

/**
 * Put `wanted` in `parent` in that order, touching the DOM only when the
 * order on screen differs: re-appending moves an element, and a flat map whose
 * order has not changed should cost nothing.
 */
function reorder(parent: Element, wanted: readonly Element[]): void {
  const current = parent.children
  let same = current.length === wanted.length
  for (let i = 0; same && i < wanted.length; i++) same = current[i] === wanted[i]
  if (same) return
  for (const el of wanted) parent.appendChild(el)
}
