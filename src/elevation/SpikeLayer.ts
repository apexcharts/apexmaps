/**
 * Spike series on the page: one group per spike, or a few batched paths for a
 * large series, in the renderer's symbol layer. One per map, added to the
 * renderer on first draw, which then keeps it in step with the camera.
 *
 * @module elevation/SpikeLayer
 */
import type { StrokeOptions, WorldPoint } from '../types'
import type { ColumnRenderer, ElevationKit, RendererLayer } from '../modules/hosts'
import { outsideDisc, reorder, round2 } from './svg'
import type { DiscSpec } from './svg'

/**
 * One spike: a base in world space and its outline relative to it in screen
 * pixels, so a pan or a zoom moves it with one write and never reshapes it.
 * Spikes arrive in the order they must be painted (see `Spike`).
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

/**
 * Spikes painted per band when batched: this many bands, each a few paths.
 * Enough that a tall spike in front still covers most of what is behind it,
 * few enough that a batched series stays a handful of elements.
 */
const SPIKE_BANDS = 8

export class SpikeLayer implements RendererLayer {
  /** One group per spike, by `seriesId:key`, and where its base is. */
  private readonly byKey = new Map<string, SVGGElement>()
  private readonly world = new Map<string, WorldPoint>()
  /** A batched series' spikes, by series id, so a camera change can repaint them. */
  private readonly batches = new Map<string, SpikeSpec[]>()
  /** The disc each spike series' far group is clipped outside of, by series id. */
  private readonly discs = new Map<string, DiscSpec>()

  constructor(
    private readonly renderer: ColumnRenderer,
    private readonly kit: Pick<ElevationKit, 'svg' | 'remove'>,
  ) {}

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
  draw({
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
    const { renderer } = this
    if (!renderer.symbolLayer) return
    const { svg, remove } = this.kit
    const group = renderer.ensureGroup(renderer.symbolLayer, seriesId, 'apexmaps-spikes')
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

    const far = this.subgroup(group, 'apexmaps-spikes-far')
    const near = this.subgroup(group, 'apexmaps-spikes-near')
    if (disc && spikes.some((s) => s.far)) {
      this.discs.set(seriesId, disc)
      far.setAttribute('clip-path', `url(#${this.placeClip(seriesId)})`)
    } else {
      this.discs.delete(seriesId)
      remove(renderer.defs?.querySelector(`#${this.clipId(seriesId)}`) ?? null)
      far.removeAttribute('clip-path')
    }

    if (batched) {
      this.clearElements(seriesId)
      this.batches.set(seriesId, spikes)
      this.paintBatch(seriesId)
      return
    }
    this.batches.delete(seriesId)
    for (const el of Array.from(group.querySelectorAll('.apexmaps-spike-batch'))) el.remove()

    const seen = new Set<string>()
    const wanted: { far: SVGGElement[]; near: SVGGElement[] } = { far: [], near: [] }
    for (const spec of spikes) {
      const key = `${seriesId}:${spec.key}`
      seen.add(key)
      let el = this.byKey.get(key)
      if (!el) {
        el = svg('g', { class: 'apexmaps-spike' }) as SVGGElement
        el.appendChild(svg('path', { class: 'apexmaps-spike-lit' }))
        el.appendChild(svg('path', { class: 'apexmaps-spike-shade', stroke: 'none' }))
        this.byKey.set(key, el)
      }
      el.setAttribute('data-key', spec.key)
      el.setAttribute('data-item', String(spec.item))
      el.setAttribute('data-series', seriesId)
      const [sx, sy] = renderer.viewport.worldToScreen(spec.world)
      this.world.set(key, spec.world)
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
    for (const [key, el] of this.byKey) {
      if (!key.startsWith(`${seriesId}:`) || seen.has(key)) continue
      remove(el)
      this.byKey.delete(key)
      this.world.delete(key)
    }
    reorder(far, wanted.far)
    reorder(near, wanted.near)
  }

  /** Re-place every spike from its base after a camera change; repaint batches and clips. */
  position(): void {
    const { viewport } = this.renderer
    for (const [key, world] of this.world) {
      const el = this.byKey.get(key)
      if (!el) continue
      const [sx, sy] = viewport.worldToScreen(world)
      el.setAttribute('transform', `translate(${round2(sx)},${round2(sy)})`)
    }
    // A batched series is a few paths in screen space, so a camera change
    // rewrites them; the clip outside a globe's disc follows the disc.
    for (const seriesId of this.batches.keys()) this.paintBatch(seriesId)
    for (const seriesId of this.discs.keys()) this.placeClip(seriesId)
  }

  /** A spike series' far or near group, created on first use, far first. */
  private subgroup(group: SVGGElement, className: string): SVGGElement {
    let sub = group.querySelector<SVGGElement>(`:scope > g.${className}`)
    if (!sub) {
      sub = this.kit.svg('g', { class: className }) as SVGGElement
      if (className === 'apexmaps-spikes-far') group.insertBefore(sub, group.firstChild)
      else group.appendChild(sub)
    }
    return sub
  }

  private clipId(seriesId: string): string {
    return `apexmaps-spike-clip-${this.renderer.uid}-${seriesId}`
  }

  /**
   * Write the clip outside a spike series' globe: the whole plot and well past
   * it, less the disc, filled even-odd. In screen space, like the spikes, so
   * it follows the disc as the camera moves. Returns its id.
   */
  private placeClip(seriesId: string): string {
    const { defs, viewport } = this.renderer
    const id = this.clipId(seriesId)
    const disc = this.discs.get(seriesId)
    if (!defs || !disc) return id
    let clip = defs.querySelector<SVGClipPathElement>(`#${id}`)
    if (!clip) {
      const { svg } = this.kit
      clip = svg('clipPath', { id, clipPathUnits: 'userSpaceOnUse' }) as SVGClipPathElement
      clip.appendChild(svg('path', { 'clip-rule': 'evenodd' }))
      defs.appendChild(clip)
    }
    const [cx, cy] = viewport.worldToScreen([disc.cx, disc.cy])
    const r = disc.r * (viewport.camera.k || 1)
    const w = viewport.width || 1000
    const h = viewport.height || 1000
    clip.firstElementChild?.setAttribute('d', outsideDisc(cx, cy, r, w, h))
    return id
  }

  /** Repaint a batched spike series from its specs at the current camera. */
  private paintBatch(seriesId: string): void {
    const { symbolLayer, viewport } = this.renderer
    const spikes = this.batches.get(seriesId)
    const group = symbolLayer?.querySelector<SVGGElement>(`g[data-series="${seriesId}"]`)
    if (!spikes || !group) return
    const far = this.subgroup(group, 'apexmaps-spikes-far')
    const near = this.subgroup(group, 'apexmaps-spikes-near')
    const paint = (target: SVGGElement, list: SpikeSpec[]) => {
      // Consecutive bands of the paint order; within a band one path per
      // colour for the spikes and one per shade for their shaded halves.
      const out: { fill: string; d: string; shade: boolean }[] = []
      const size = Math.max(1, Math.ceil(list.length / SPIKE_BANDS))
      for (let start = 0; start < list.length; start += size) {
        const lit = new Map<string, string>()
        const shaded = new Map<string, string>()
        for (const spec of list.slice(start, start + size)) {
          const [sx, sy] = viewport.worldToScreen(spec.world)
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
          path = this.kit.svg('path', {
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

  private clearElements(seriesId: string): void {
    for (const [key, el] of this.byKey) {
      if (!key.startsWith(`${seriesId}:`)) continue
      this.kit.remove(el)
      this.byKey.delete(key)
      this.world.delete(key)
    }
  }

  /** A spike's group, for hover and selection styling. */
  spikeFor(seriesId: string, key: string | number): SVGGElement | undefined {
    return this.byKey.get(`${seriesId}:${key}`)
  }

  markFor(seriesId: string, key: string | number): SVGElement | undefined {
    return this.spikeFor(seriesId, key)
  }

  clear(seriesId: string): void {
    this.clearElements(seriesId)
    this.batches.delete(seriesId)
    this.discs.delete(seriesId)
    this.kit.remove(this.renderer.defs?.querySelector(`#${this.clipId(seriesId)}`) ?? null)
  }

  destroy(): void {
    this.byKey.clear()
    this.world.clear()
    this.batches.clear()
    this.discs.clear()
  }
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
