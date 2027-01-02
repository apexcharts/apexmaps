/**
 * A pixel map's columns on the page: the faces of every series, the raised
 * copy of a hovered region, and the clip that keeps a globe's far spikes off
 * its face. One per map, added to the renderer on first draw.
 *
 * @module elevation/ColumnLayer
 */
import type { ColumnRenderer, ElevationKit, RendererLayer } from '../modules/hosts'
import { outsideDisc, reorder } from './svg'
import type { DiscSpec } from './svg'

/**
 * One face of a pixel map's columns, outlined in world space. Faces arrive in
 * the order they must be painted, back row first (see `PixelColumns`).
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

export class ColumnLayer implements RendererLayer {
  /**
   * Column faces, kept apart from the renderer's region paths so the region
   * lookups (`markFor`, the layout morph, pruning) never mistake a face for
   * the region it belongs to.
   */
  private readonly byKey = new Map<string, SVGPathElement>()
  /** The faces of each region, by `seriesId:featureKey`, for hover. */
  private readonly byFeature = new Map<string, SVGPathElement[]>()
  /** World-space clips for a pixel globe's far spikes, by series id. */
  private readonly clips = new Map<string, SVGClipPathElement>()

  constructor(
    private readonly renderer: ColumnRenderer,
    private readonly kit: Pick<ElevationKit, 'svg' | 'remove'>,
  ) {}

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
  draw(faces: ColumnFaceSpec[], seriesId: string, disc: DiscSpec | null): void {
    const marks = this.renderer.marksLayer
    if (!marks) return
    const { svg, remove } = this.kit
    const prefix = `${seriesId}:`
    for (const key of this.byFeature.keys()) {
      if (key.startsWith(prefix)) this.byFeature.delete(key)
    }
    const series = marks.querySelector<SVGGElement>(`g[data-series="${seriesId}"]`)
    let layer = series?.querySelector<SVGGElement>(':scope > g.apexmaps-columns') ?? null
    if (!faces.length || !series) {
      this.clear(seriesId)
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
      let path = this.byKey.get(key)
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
        }) as SVGPathElement
        this.byKey.set(key, path)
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
      if (spec.stroke) rim(path, spec.stroke)
      else path.removeAttribute('stroke')
      ;(spec.far ? behind : ordered).push(path)
      const byFeature = `${prefix}${spec.featureKey}`
      const list = this.byFeature.get(byFeature)
      if (list) list.push(path)
      else this.byFeature.set(byFeature, [path])
    }
    for (const [key, el] of this.byKey) {
      if (!key.startsWith(prefix) || seen.has(key)) continue
      remove(el)
      this.byKey.delete(key)
      changed = true
    }
    let farGroup = layer.querySelector<SVGGElement>(':scope > g.apexmaps-columns-far')
    if (behind.length || (disc && farGroup)) {
      if (!farGroup) {
        farGroup = svg('g', { class: 'apexmaps-columns-far' }) as SVGGElement
        changed = true
      }
      if (disc) farGroup.setAttribute('clip-path', `url(#${this.placeClip(seriesId, disc)})`)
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
  private placeClip(seriesId: string, disc: DiscSpec): string {
    const { renderer } = this
    const id = `apexmaps-column-clip-${renderer.uid}-${seriesId}`
    let clip = this.clips.get(seriesId)
    if (!clip && renderer.defs) {
      const { svg } = this.kit
      clip = svg('clipPath', { id, clipPathUnits: 'userSpaceOnUse' }) as SVGClipPathElement
      clip.appendChild(svg('path', { 'clip-rule': 'evenodd' }))
      renderer.defs.appendChild(clip)
      this.clips.set(seriesId, clip)
    }
    const w = renderer.viewport.width || 1000
    const h = renderer.viewport.height || 1000
    clip?.firstElementChild?.setAttribute('d', outsideDisc(disc.cx, disc.cy, disc.r, w, h))
    return id
  }

  /**
   * Rewrite the outlines of faces already drawn, and nothing else: one frame of
   * a grow or a tween. Fill, order and identity are left alone, so a frame costs
   * one attribute per face and a hovered face keeps its tint.
   *
   * Returns false, having written nothing, when a face in the list is not on
   * the map; the caller draws the frame with `draw` instead.
   */
  move(faces: ColumnFaceSpec[], seriesId: string): boolean {
    const paths: SVGPathElement[] = []
    for (const spec of faces) {
      const path = this.byKey.get(`${seriesId}:col:${spec.key}`)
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
  lift(faces: readonly ColumnFaceSpec[], lift = 0, rise = false): void {
    const marks = this.renderer.marksLayer
    const { svg, remove } = this.kit
    const previous = marks?.querySelector(':scope > g.apexmaps-column-lift') ?? null
    if (!faces.length || !marks) {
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
      if (spec.stroke) rim(path, spec.stroke)
      group.appendChild(path)
    }
    if (previous) previous.replaceWith(group)
    else marks.appendChild(group)
  }

  /** The faces of a region's columns, for hover. Empty when it has none. */
  columnsFor(seriesId: string, key: string | number): readonly SVGPathElement[] {
    return this.byFeature.get(`${seriesId}:${key}`) ?? []
  }

  clear(seriesId: string): void {
    const { remove } = this.kit
    remove(this.clips.get(seriesId) ?? null)
    this.clips.delete(seriesId)
    const prefix = `${seriesId}:`
    for (const [key, el] of this.byKey) {
      if (!key.startsWith(prefix)) continue
      remove(el)
      this.byKey.delete(key)
    }
    for (const key of this.byFeature.keys()) {
      if (key.startsWith(prefix)) this.byFeature.delete(key)
    }
  }

  destroy(): void {
    this.byKey.clear()
    this.byFeature.clear()
    this.clips.clear()
  }
}

/** The light rim round a column's top. */
function rim(path: Element, stroke: string): void {
  path.setAttribute('stroke', stroke)
  path.setAttribute('stroke-width', '0.6')
  path.setAttribute('stroke-linejoin', 'round')
  path.setAttribute('vector-effect', 'non-scaling-stroke')
}
