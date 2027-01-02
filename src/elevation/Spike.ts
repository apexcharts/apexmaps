/**
 * Spike series: a thin upright triangle on each point, whose length shows a value.
 *
 * A point magnitude mark, like a bubble, with three decisions of its own:
 *
 * 1. **Linear lengths.** A spike is read by how tall it is, so the square root
 *    that is right for a bubble's area would understate every difference.
 * 2. **Back to front.** Spikes are painted by their base, furthest first, so a
 *    tall spike in front covers the ones behind it as it would in the world,
 *    and a short spike behind a tall one is still found by the pointer on the
 *    part of it that shows.
 * 3. **Screen-sized.** Lengths and widths are screen pixels and stay so as the
 *    reader zooms, as a bubble's radius does: a length is a value, not a piece
 *    of the ground, and a spike grown with the zoom would soon leave the plot.
 *
 * `direction: 'radial'` stands each spike out from the centre of an
 * orthographic globe instead. Its tip is then an exact radial scaling of its
 * base, because the orthographic projection scales radially, so a spike whose
 * base has turned out of sight can still rise into view past the limb. Those
 * are drawn in a group the renderer clips to the outside of the disc, so only
 * the part standing in the sky shows. Radial spikes are sorted far to near.
 *
 * Past `BATCH_ITEMS` rows the renderer paints spikes as a few batched paths
 * instead of one element each, and the map finds them by proximity.
 *
 * Part of the elevation module: the core functions it uses come in the
 * `kit` the map hands over, so this file loads none of them.
 *
 * @module elevation/Spike
 */

import type { Scale } from '../scales/Scale'
import type { SizeScale } from '../scales/SizeScale'
import type { JoinResult } from '../data/Join'
import type { Viewport } from '../geo/Viewport'
import type { ElevationKit, SpikeSeriesView } from '../modules/hosts'
import type {
  BubbleDatum,
  LonLat,
  MarkItem,
  NormalizedGeo,
  SizeLegendEntry,
  SpikeSeriesOptions,
  WorldPoint,
} from '../types'
import type { SpikeSpec } from './SpikeLayer'
import { columnShades, radialAutoCap, rangeCap, rangeCapWarning } from './shared'

const DEFAULT_COLOR = '#008FFB'
const RAD = Math.PI / 180

/** Base width in screen pixels, standing up the screen and standing off a globe. */
const DEFAULT_WIDTH = 7
const DEFAULT_RADIAL_WIDTH = 6

/**
 * The tallest spike when unset: this share of the plot's shorter side. Radial
 * spikes take `RADIAL_CAP_SHARE` of the globe's radius instead.
 */
const UP_CAP_SHARE = 0.15

/** `height.shading` when unset: the shaded half is this much darker. */
const DEFAULT_SHADING = 0.3

/**
 * Above this many rows the renderer batches the spikes into a few paths and
 * hover works by proximity. One element per spike is what costs at scale:
 * measured on the prototype, a turning globe spent 48ms a frame at 4x CPU on
 * about 4,200 elements, and 21ms batched.
 */
export const BATCH_ITEMS = 2000

/** A spike shorter than this on screen is not drawn: it would be a speck. */
const MIN_LENGTH = 0.3

export interface SpikeItem extends MarkItem {
  /** The key its element is kept under; see `series/keys`. `key` is the page's. */
  markKey: string
  lonLat: LonLat
  /**
   * The base in world space. Standing up, null when the base is hidden. Radial,
   * set even behind the globe, where the projection puts it on the disc under
   * the place, because the tip may still rise past the limb.
   */
  world: WorldPoint | null
  /** Length in screen pixels, or null when the row has no value. */
  length: number | null
  /** Value driving the optional colour scale, when one is configured. */
  colorValue: number | null
  /**
   * Radial only: the cosine of the base's angle from the centre of the view,
   * 1 facing the reader and below 0 behind the globe. 1 when standing up.
   */
  depth: number
}

/** Where one spike is drawn at a zoom: what the renderer and hit testing share. */
interface SpikeLayout {
  item: number
  /** The tip, relative to the base, in screen pixels. */
  tip: [number, number]
  /** The base's right-hand corner, relative to the base, in screen pixels. */
  side: [number, number]
  /** Behind the globe: only the part outside the disc shows. */
  far: boolean
  depth: number
}

export class SpikeSeries implements SpikeSeriesView {
  static readonly type = 'spike' as const
  static readonly kind = 'spikes' as const

  readonly type = 'spike' as const
  readonly kind = 'spikes' as const
  readonly config: SpikeSeriesOptions
  private readonly palette: readonly string[] | undefined
  readonly index: number
  readonly id: string
  readonly warnings: string[] = []

  readonly items: SpikeItem[] = []
  readonly colorScale: Scale | null = null
  readonly join: JoinResult | null = null
  /** The direction drawn: `'radial'` is refused anywhere but a globe. */
  readonly direction: 'up' | 'radial'
  /** Base width in screen pixels. */
  readonly width: number
  /**
   * Colour classes switched off from the legend. A muted class hides its
   * spikes, as it hides a bubble: a spike is nothing but its datum.
   */
  readonly mutedClasses = new Set<number>()

  private readonly viewport: Viewport
  private readonly values: (number | null)[]
  private lengths: SizeScale
  /** The cap the scale was built with, so a resize that changes it rebuilds it. */
  private scaleCap = Number.NaN
  private layoutCache: { k: number; spikes: SpikeLayout[] } | null = null
  private readonly shades = new Map<string, string>()
  private readonly kit: ElevationKit

  constructor({
    config,
    geo,
    index,
    viewport,
    palette,
    kit,
  }: {
    config: SpikeSeriesOptions
    geo: NormalizedGeo
    index: number
    viewport: Viewport
    /** The theme's categorical palette, row 1 first, as a bubble takes it. */
    palette?: readonly string[]
    /** The core functions the series uses, handed over by the map. */
    kit: ElevationKit
  }) {
    this.kit = kit
    const { createScale, readNumber, readText, RowKeys, rowPositions } = kit
    this.config = config
    this.index = index
    this.id = `s${index}`
    this.palette = palette
    this.viewport = viewport

    let direction: 'up' | 'radial' = config.direction === 'radial' ? 'radial' : 'up'
    if (direction === 'radial' && !viewport.isGlobeView) {
      // Only the orthographic projection scales radially, so only there is a
      // spike's tip a true point above its base. Anywhere else a "radial"
      // spike would point at whatever the projection's centre happens to be.
      this.warnings.push(
        "direction: 'radial' stands spikes off an orthographic globe and has no meaning on this projection; drawing them 'up'",
      )
      direction = 'up'
    }
    this.direction = direction

    const asked = config.width
    const validWidth = asked != null && Number.isFinite(asked) && asked > 0
    if (asked != null && !validWidth) {
      this.warnings.push(`width ${String(asked)} is not a positive number; using the default`)
    }
    this.width = validWidth ? asked : direction === 'radial' ? DEFAULT_RADIAL_WIDTH : DEFAULT_WIDTH

    const rows = (config.data ?? []) as readonly BubbleDatum[]
    const placed = rowPositions({
      rows,
      geo,
      viewport,
      joinBy: config.joinBy,
      fuzzyJoin: config.fuzzyJoin,
    })
    this.join = placed.join

    const valueField = config.height?.field ?? config.valueField ?? 'value'
    const values: (number | null)[] = []
    const colorValues: (number | null)[] = []
    const keys = new RowKeys(rows, (i) => `${this.id}-${i}`)
    rows.forEach((datum, i) => {
      const value = readNumber(datum, valueField)
      values.push(value)
      const colorValue = config.colorField ? readNumber(datum, config.colorField) : value
      colorValues.push(colorValue)
      const lonLat = placed.positions[i]
      if (!lonLat) return
      this.items.push({
        ...keys.at(i),
        name: readText(datum, 'name'),
        value,
        colorValue,
        datum,
        lonLat,
        world: null,
        length: null,
        depth: 1,
      })
    })
    this.values = values

    const repeated = keys.warning('spike')
    if (repeated) this.warnings.push(repeated)
    if (placed.missing) {
      this.warnings.push(
        `${placed.missing} spike datum(s) had no position: supply lon/lat, or a joinBy that matches geometry so the centroid can be used`,
      )
    }

    const held = rangeCapWarning(viewport, config.height?.range, direction === 'radial', 'spike')
    if (held) this.warnings.push(held)

    this.lengths = this.makeScale()
    this.warnings.push(...this.lengths.warnings)

    if (config.colorScale) {
      this.colorScale = createScale(colorValues, config.colorScale, { categorical: palette })
      this.warnings.push(...this.colorScale.warnings)
    }

    this.reproject(viewport)
  }

  /**
   * The tallest spike the options allow, in screen pixels. An explicit range is
   * held to the room there is for it: radially, to the room the map's fit
   * leaves round the globe (past it the globe is squeezed to a point); standing
   * up, to half the plot's height, as a column is.
   */
  heightCap(): number {
    const range = this.config.height?.range
    const vp = this.viewport
    if (range && Number.isFinite(range[1]) && range[1] >= 0) {
      return rangeCap(vp, range, this.direction === 'radial') ?? range[1]
    }
    if (this.direction === 'radial') return radialAutoCap(vp)
    return UP_CAP_SHARE * Math.min(vp.width || 600, vp.height || 400)
  }

  private makeScale(): SizeScale {
    const h = this.config.height ?? {}
    const cap = this.heightCap()
    this.scaleCap = cap
    let max = 0
    for (const v of this.values) if (v != null && v > max) max = v
    return this.kit.createSizeScale(this.values, {
      scale: h.scale ?? 'linear',
      // Zero is the ground, as for a column: a spike's length starts from
      // nothing, and a negative value has nowhere to go but flat.
      domain: h.domain ?? [0, max > 0 ? max : 1],
      range: [Math.min(cap, Math.max(0, h.range?.[0] ?? 0)), cap],
    })
  }

  /** The scale from values to lengths in screen pixels. */
  get heightScale(): SizeScale {
    return this.lengths
  }

  /**
   * Recompute positions after a projection, size or rotation change. The
   * automatic tallest spike follows the plot and the globe's radius, so a
   * resize that changes either rebuilds the scale.
   */
  reproject(viewport: Viewport = this.viewport): void {
    this.layoutCache = null
    if (Math.abs(this.heightCap() - this.scaleCap) > 1e-6) this.lengths = this.makeScale()
    const radial = this.direction === 'radial'
    const [cl, cp] = viewport.subObserver()
    const sinP0 = Math.sin(cp * RAD)
    const cosP0 = Math.cos(cp * RAD)
    for (const item of this.items) {
      const v = item.value
      item.length = v == null ? null : v > 0 ? (this.lengths.radius(v) ?? 0) : 0
      if (radial) {
        const [lon, lat] = item.lonLat
        item.depth =
          sinP0 * Math.sin(lat * RAD) + cosP0 * Math.cos(lat * RAD) * Math.cos((lon - cl) * RAD)
        item.world = viewport.project(item.lonLat)
      } else {
        item.depth = 1
        item.world = this.kit.projectVisible(viewport, item.lonLat)
      }
      // Where keyboard order and a box selection find the row: its base, when
      // that is on the visible face.
      item.anchor = item.world && item.depth >= 0 ? item.world : undefined
    }
  }

  /**
   * Where each drawn spike stands at zoom `k`, in paint order: standing up,
   * by base from the back of the screen to the front; radial, the far spikes
   * first and then the near ones, each far to near.
   */
  private layout(k: number): SpikeLayout[] {
    if (this.layoutCache && this.layoutCache.k === k) return this.layoutCache.spikes
    const out: SpikeLayout[] = []
    const half = this.width / 2
    const radial = this.direction === 'radial'
    const disc = radial ? this.disc() : null
    this.items.forEach((item, i) => {
      const world = item.world
      const length = item.length
      if (!world || length == null || this.isMuted(item)) return
      if (!radial || !disc) {
        if (length < MIN_LENGTH) return
        out.push({ item: i, tip: [0, -length], side: [half, 0], far: false, depth: world[1] })
        return
      }
      // The base's offset from the centre of the disc, as a share of the
      // radius: the sine of its angle from the view centre, pointing the way
      // the spike leans on screen.
      const ox = (world[0] - disc.cx) / disc.r
      const oy = (world[1] - disc.cy) / disc.r
      const s = Math.hypot(ox, oy)
      const far = item.depth < 0
      // Behind the globe only what stands past the limb shows: the tip has to
      // reach beyond the disc, whose radius on screen is r k.
      if (far && !(s * (1 + length / (disc.r * k)) > 1)) return
      const tip: [number, number] = [ox * length, oy * length]
      if (Math.hypot(tip[0], tip[1]) < MIN_LENGTH) return
      // The right-hand side of the spike as it leans, for the shaded half.
      // At the centre of the disc the lean is undefined, and the spike is
      // pointing at the reader with nothing to show anyway.
      const ux = s > 1e-9 ? ox / s : 0
      const uy = s > 1e-9 ? oy / s : -1
      out.push({ item: i, tip, side: [-uy * half, ux * half], far, depth: item.depth })
    })
    if (radial) out.sort((a, b) => Number(b.far) - Number(a.far) || a.depth - b.depth)
    else out.sort((a, b) => a.depth - b.depth)
    this.layoutCache = { k, spikes: out }
    return out
  }

  /** The globe's disc in world space: its centre and radius. */
  disc(): { cx: number; cy: number; r: number } | null {
    const vp = this.viewport
    const centre = vp.project(vp.subObserver())
    const r = vp.projection?.scale()
    if (!centre || !r || !(r > 0)) return null
    return { cx: centre[0], cy: centre[1], r }
  }

  /** Whether the renderer should paint this series as batched paths. */
  get batched(): boolean {
    return this.items.length > BATCH_ITEMS
  }

  /** Spike specs for the renderer at zoom `k`, in paint order. */
  spikes(k: number): SpikeSpec[] {
    const shading = this.config.height?.shading
    return this.layout(k).map((s) => {
      const item = this.items[s.item]
      const fill = this.fillFor(item)
      return {
        key: item.markKey,
        item: s.item,
        world: item.world as WorldPoint,
        tip: s.tip,
        side: s.side,
        far: s.far,
        fill,
        shade: this.shadeFor(fill, shading),
      }
    })
  }

  /**
   * The drawn spikes as segments from base to tip in world space at zoom `k`,
   * which is what the map measures a pointer against to find a spike by
   * proximity. A far spike's segment starts at the limb, where it comes into
   * view, not at its hidden base.
   */
  segments(k: number): { item: number; from: WorldPoint; to: WorldPoint }[] {
    const disc = this.direction === 'radial' ? this.disc() : null
    return this.layout(k).map((s) => {
      const base = this.items[s.item].world as WorldPoint
      const to: WorldPoint = [base[0] + s.tip[0] / k, base[1] + s.tip[1] / k]
      let from = base
      if (s.far && disc) {
        // Where the spike crosses the limb: the point at the disc's radius
        // along the same line from the centre.
        const ox = base[0] - disc.cx
        const oy = base[1] - disc.cy
        const len = Math.hypot(ox, oy) || 1
        from = [disc.cx + (ox / len) * disc.r, disc.cy + (oy / len) * disc.r]
      }
      return { item: s.item, from, to }
    })
  }

  /** The tip of a spike in world space at zoom `k`: where its tooltip points. */
  tipOf(item: SpikeItem, k: number): WorldPoint | undefined {
    const index = this.items.indexOf(item)
    const s = this.layout(k).find((l) => l.item === index)
    if (!s || !item.world) return item.world ?? undefined
    return [item.world[0] + s.tip[0] / k, item.world[1] + s.tip[1] / k]
  }

  /**
   * Whether a zoom has changed which far spikes rise past the limb. Only a
   * radial series has any: its lengths are screen pixels and the globe grows
   * with the zoom, so a spike behind the globe that cleared the limb at one
   * zoom can be swallowed by the disc at a closer one.
   */
  needsRedraw(k: number): boolean {
    return this.direction === 'radial' && !!this.layoutCache && this.layoutCache.k !== k
  }

  /**
   * How many radial spikes on the visible face show less than half their
   * length in the current view, as "n of the m", or null when it is a small
   * share. A spike's length on screen is its length times the sine of its
   * angle from the view centre, so under half means within 30 degrees of it.
   */
  private foreshortened(): string | null {
    if (this.direction !== 'radial') return null
    let facing = 0
    let short = 0
    for (const item of this.items) {
      if (!item.world || !(item.length && item.length > 0) || item.depth < 0) continue
      facing++
      if (Math.sqrt(Math.max(0, 1 - item.depth * item.depth)) < 0.5) short++
    }
    return facing && short / facing >= FORESHORTENED_SHARE ? `${short} of the ${facing}` : null
  }

  itemAt(index: number): SpikeItem | undefined {
    return this.items[index]
  }

  fillFor(item: SpikeItem): string {
    if (this.colorScale) return this.colorScale.color(item.colorValue)
    return this.config.color ?? this.palette?.[0] ?? DEFAULT_COLOR
  }

  /** The shaded half's fill: the spike's colour darkened, or lightened when it is dark. */
  private shadeFor(fill: string, shading: number | undefined): string {
    let shade = this.shades.get(fill)
    if (shade == null) {
      const s = Number.isFinite(shading) ? (shading as number) : DEFAULT_SHADING
      shade = columnShades(fill, s, this.kit).shaded
      this.shades.set(fill, shade)
    }
    return shade
  }

  /** Whether the legend has switched off the colour class this spike falls in. */
  isMuted(item: SpikeItem): boolean {
    if (!this.mutedClasses.size || !this.colorScale) return false
    const value = item.colorValue
    if (typeof value !== 'number' || !Number.isFinite(value)) return false
    return this.mutedClasses.has(this.colorScale.classIndex(value))
  }

  legendTitle(): string | undefined {
    return this.config.name
  }

  /**
   * Reference spikes for the key, shortest first, no taller than `tallest`
   * pixels: round values, as the bubble size key picks them. Spikes keep
   * their length at any zoom, so the key is drawn once.
   */
  heightKey(tallest: number, format?: (value: number) => string): SizeLegendEntry[] {
    let max = this.lengths.domain[1]
    let entries = this.lengths.legendEntries(3, format, max)
    // Halved until the tallest fits: a key taller than the legend around it
    // would be a second map rather than a caption for this one.
    for (let i = 0; i < 24 && entries.length && entries[0].radius > tallest; i++) {
      max /= 2
      entries = this.lengths.legendEntries(3, format, max)
    }
    return entries.filter((e) => e.radius > 0).reverse()
  }

  /**
   * Switch a colour class off, or back on. Returns the new muted state. Only
   * the colour legend toggles; the key of reference spikes is a length, not a
   * class, exactly as a bubble's size key is.
   */
  toggleClass(classIndex: number): boolean {
    if (!this.colorScale) return false
    this.layoutCache = null
    if (this.mutedClasses.has(classIndex)) {
      this.mutedClasses.delete(classIndex)
      return false
    }
    this.mutedClasses.add(classIndex)
    return true
  }

  legendItems(): never[] {
    return []
  }

  describe(item: SpikeItem): string {
    const name = item.name ?? item.key
    if (item.value == null) return `${name}, no value`
    const label = this.config.name ?? 'value'
    return `${name}, ${label} ${formatValue(item.value)}`
  }

  advise(): string[] {
    const notes: string[] = []
    const values = this.items.map((i) => i.value).filter((v): v is number => v != null)
    if (!values.length) return notes
    const h = this.config.height ?? {}
    if (values.some((v) => v < 0)) {
      notes.push(
        'spike values include negatives, which have nowhere to stand below the ground and are drawn with no length. Consider splitting the series by sign',
      )
    }
    if (h.scale === 'sqrt') {
      notes.push(
        "height uses a 'sqrt' scale, which is right for a bubble's area but understates every difference in a spike, which is read by its length. 'linear' is the default for that reason",
      )
    }
    const foreshortened = this.foreshortened()
    if (foreshortened) {
      notes.push(
        `${foreshortened} radial spikes facing the reader show less than half their length, because a spike near the centre of the disc points at the reader. Radial spikes present a globe rather than compare values: turn the view so the data sits towards the limb, or use direction: 'up' to read lengths`,
      )
    }
    return notes
  }
}

/**
 * A share of radial spikes past which the advice speaks up. Measured on the
 * prototype with the view centred on the data: about one in five of the
 * spikes on the visible face showed under half their length.
 */
const FORESHORTENED_SHARE = 0.2

function formatValue(v: number): string {
  return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2)
}
