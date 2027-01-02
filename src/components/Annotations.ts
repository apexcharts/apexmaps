/**
 * Annotations: the editorial layer.
 *
 * A map with data on it says what is where. An annotation says what the reader
 * is supposed to notice, and that is usually the actual point of publishing the
 * map. Three anchoring modes, because there are three things authors point at:
 *
 * - **points** at a coordinate: "epicentre", "the new plant".
 * - **features** by key: anchored at the same point the label engine picks, so
 *   it tracks the geometry through a projection change instead of drifting off
 *   the shape it belongs to.
 * - **areas** over a box or any geometry: "the drought region".
 *
 * Four decisions worth stating, because each is a place a naive implementation
 * behaves worse in a way that is hard to notice:
 *
 * 1. **Annotations never lose a collision; generated labels yield to them.**
 *    An author placed the annotation deliberately, and a feature label is
 *    produced by a rule. Dropping the deliberate one because the generated one
 *    got there first is exactly backwards, so annotations lay out first and
 *    hand their boxes to the label engine as already-occupied space.
 * 2. **Inert to the pointer.** An annotation sits over data by definition, and
 *    a chip that swallows the hover of the country it is explaining would make
 *    the map worse than an unannotated one.
 * 3. **Anchors live in world space, text in screen space.** Same split as
 *    labels: the anchor tracks the geography through pan and zoom, while the
 *    text keeps its size, because editorial type that grows with the camera
 *    stops being type and becomes decoration.
 * 4. **Areas go through the projection**, so a "box" over the Arctic bows the
 *    way the graticule does rather than staying a screen-space rectangle that
 *    claims the projection is flat.
 *
 * Each annotation keeps its nodes from one camera frame to the next, keyed by
 * its id: a frame moves what is already there rather than rebuilding the layer.
 * That is cheaper, and it is also what lets an annotation fade, because a CSS
 * transition never runs on a node that is replaced every frame.
 *
 * A story scene shows some annotations and hides others (see
 * {@link AnnotationFilter}). Those fade in and out rather than popping, and an
 * annotation on its way out keeps tracking the camera until it has gone, but
 * gives up its space at once, so labels do not wait on a fade to come back.
 *
 * @module components/Annotations
 */

import { svg, empty, remove, type Attrs } from '../utils/dom'
import { markerPath, isPointAnchored } from '../renderers/Shapes'
import type { SvgRenderer } from '../renderers/SvgRenderer'
import { estimateTextWidth, type Box } from './Labels'
import type { Viewport } from '../geo/Viewport'
import { projectVisible } from '../geo/Placement'
import type {
  AnnotationConnector,
  AnnotationLabel,
  AnnotationMarker,
  AnnotationOptions,
  BBox4,
  FeatureAnnotation,
  LonLat,
  MarkerShape,
  StrokeOptions,
  WorldPoint,
} from '../types'

const DEFAULT_MARKER_SIZE = 9
const DEFAULT_FONT_SIZE = 11
const DEFAULT_PADDING = 4
const DEFAULT_GAP = 10

/** Opacity 0 for the first painted frame of an annotation a scene shows. */
const ENTERING = 'apexmaps-annotation--entering'
/** Opacity 0, transitioned to, for an annotation a scene has hidden. */
const EXITING = 'apexmaps-annotation--exiting'

/**
 * Which annotations a story owns, and which of those are on screen.
 *
 * An annotation is owned when its own `id` is in `owned`, and an owned one is
 * drawn only while its id is also in `visible`. Everything else, including any
 * annotation without an id, is drawn as it always is, so a permanent source
 * note or title chip needs no scene to name it.
 */
export interface AnnotationFilter {
  owned: ReadonlySet<string>
  visible: ReadonlySet<string>
}

/** Whether `filter` lets the annotation with its own `id` draw. */
function shows(filter: AnnotationFilter | null, id: string | undefined): boolean {
  return !filter || id === undefined || !filter.owned.has(id) || filter.visible.has(id)
}

/** A laid-out annotation, resolved to world space and ready to draw. */
interface Resolved {
  id: string
  /** The annotation's own `id`, which a filter matches; generated ids never match. */
  ownId: string | undefined
  /**
   * Unique within the set, where `id` need not be: two annotations given the
   * same id still draw one each, as they always have, so the second is keyed
   * apart rather than taking over the first one's nodes.
   */
  key: string
  kind: 'point' | 'feature' | 'area'
  world: WorldPoint
  label: AnnotationLabel | null
  marker: AnnotationMarker | null
  connector: AnnotationConnector | undefined
  className?: string
  /** Area and feature-outline path data, in world space. */
  d?: string
  fill?: string
  fillOpacity?: number
  stroke?: StrokeOptions
}

/** Where a chip sits relative to its anchor, worked out once per resolve. */
interface ChipGeometry {
  dx: number
  dy: number
  offsetX: number
  offsetY: number
  width: number
  height: number
  lineHeight: number
  lineCount: number
}

/**
 * The screen-space children of one annotation group, and where they were last
 * put. Their shape is fixed by the resolved item, so a camera frame only
 * rewrites the coordinates.
 */
interface Parts {
  marker: SVGPathElement | null
  connector: SVGLineElement | null
  chip: SVGRectElement | null
  text: SVGTextElement | null
  spans: SVGTSpanElement[]
  geometry: ChipGeometry | null
  sx: number
  sy: number
}

/** The nodes one annotation draws, kept from frame to frame under its key. */
interface Entry {
  item: Resolved
  /** The screen-space group, created the first time the item is on screen. */
  group: SVGGElement | null
  /** Null until built, and again whenever a resolve hands the entry a new item. */
  parts: Parts | null
  /** The world-space area or outline, for an item with path data. */
  region: SVGPathElement | null
  /** Shown by a filter change and not yet past its first painted frame. */
  entering: boolean
  /**
   * Hidden by a filter change and fading out. Still resolved and moved with the
   * camera, but reserving no space.
   */
  leaving: boolean
  /** Removes a leaving entry once its fade has run. */
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * A screen-space box an annotation occupies, for the label engine to avoid.
 * The same unit label collision uses, so reservation is just a seeded list.
 */
export type ReservedBox = Box

/**
 * How the chart exposes what annotations need to look up, so this component
 * holds no geometry of its own and cannot go stale against a drilldown.
 */
export interface AnnotationAccess {
  /** World-space anchor for a feature key, from the same map labels use. */
  anchorFor(key: string): WorldPoint | undefined
  /** The feature itself, for tracing an outline. */
  featureFor(key: string): { geometry?: unknown } | undefined
}

export class Annotations {
  readonly renderer: SvgRenderer
  readonly viewport: Viewport
  options: AnnotationOptions
  warnings: string[] = []

  /** Screen-space boxes occupied by the last layout, for label collision. */
  reserved: ReservedBox[] = []
  count = 0

  private readonly access: AnnotationAccess
  private overlayGroup: SVGGElement | null = null
  private regionGroup: SVGGElement | null = null
  private resolved: Resolved[] = []
  private entries = new Map<string, Entry>()
  /**
   * Region paths are in world space, so the camera never moves them: they are
   * rewritten after a resolve and left alone by every camera frame after it.
   */
  private regionsDirty = true
  private filter: AnnotationFilter | null
  private readonly fadeMs: () => number
  /** Owned ids a filter change has just shown, which enter when next resolved. */
  private readonly pendingEnter = new Set<string>()
  /** Entries whose enter class comes off once their first frame has painted. */
  private readonly enteringEntries = new Set<Entry>()
  private enterRaf: number | null = null

  constructor({
    renderer,
    viewport,
    options,
    access,
    filter = null,
    fadeMs = () => 0,
  }: {
    renderer: SvgRenderer
    viewport: Viewport
    options?: AnnotationOptions
    access: AnnotationAccess
    /** Which owned annotations are shown, from the first draw. */
    filter?: AnnotationFilter | null
    /**
     * How long an enter or exit fade runs, read when one starts: the map's mark
     * transition time, which is already zero under reduced motion, with
     * animations off, or past the motion budget.
     */
    fadeMs?: () => number
  }) {
    this.renderer = renderer
    this.viewport = viewport
    this.options = options ?? {}
    this.access = access
    this.filter = filter
    this.fadeMs = fadeMs
  }

  /**
   * Change which owned annotations are shown.
   *
   * The ones it hides start fading out now; the ones it shows fade in when the
   * caller next resolves and lays out, which it is expected to do at once. One
   * hidden while still fading in leaves from the opacity it had reached, and one
   * shown again while still fading out is revived in place, keeping its nodes.
   * With no fade time, hidden ones go at once and shown ones simply appear.
   *
   * @param animate False for a cut: everything lands now, with no fade, including
   *   any fade still running from an earlier change. A story asks for one when
   *   the reader prefers reduced motion, for a deep link, or for a jump.
   */
  setFilter(filter: AnnotationFilter | null, { animate = true }: { animate?: boolean } = {}): void {
    const before = this.filter
    this.filter = filter
    if (before === filter) return

    const fading = animate && this.fadeMs() > 0
    for (const id of new Set([...(before?.owned ?? []), ...(filter?.owned ?? [])])) {
      if (fading && shows(filter, id) && !shows(before, id)) this.pendingEnter.add(id)
      else this.pendingEnter.delete(id)
    }
    for (const entry of [...this.entries.values()]) {
      const shown = shows(filter, entry.item.ownId)
      if (!shown) {
        if (!fading) this.drop(entry)
        else if (!entry.leaving) this.leave(entry)
        continue
      }
      if (entry.leaving) this.revive(entry)
      if (!fading && entry.entering) {
        entry.entering = false
        this.enteringEntries.delete(entry)
        entry.group?.classList.remove(ENTERING)
        entry.region?.classList.remove(ENTERING)
      }
    }
  }

  /**
   * Resolve anchors to world space. Called once per draw, and again on a
   * projection change, but never per camera frame: projecting is the expensive
   * half and the camera does not change it.
   */
  resolve(): void {
    const { points = [], features = [], areas = [] } = this.options
    this.resolved = []
    this.warnings = []
    const keys = new Map<string, number>()
    const keyFor = (id: string): string => {
      const seen = keys.get(id) ?? 0
      keys.set(id, seen + 1)
      return seen === 0 ? id : `${id}\u0000${seen}`
    }
    // A hidden annotation is not resolved at all, so one keyed to a feature of
    // another level says nothing about not matching this one. One still fading
    // out is resolved, so it keeps tracking the geography (a turning globe
    // reprojects it), but it is hidden, so it has nothing to warn about.
    const wanted = (ownId: string | undefined, key: string): 'shown' | 'leaving' | null =>
      shows(this.filter, ownId) ? 'shown' : this.entries.get(key)?.leaving ? 'leaving' : null
    const warn = (state: 'shown' | 'leaving', message: string) => {
      if (state === 'shown') this.warnings.push(message)
    }

    points.forEach((annotation, i) => {
      const ownId = annotation.id
      const id = ownId ?? `point-${i}`
      const key = keyFor(id)
      const state = wanted(ownId, key)
      if (!state) return
      const at = annotation.at
      if (!isLonLat(at)) {
        warn(
          state,
          `annotations.points[${i}] has no usable "at": expected [lon, lat], received ${describe(at)}`,
        )
        return
      }
      const world = projectVisible(this.viewport, at as LonLat)
      // A clipped anchor is not an error: an orthographic projection legitimately
      // hides half the earth, and the annotation reappears when it is rotated
      // back into view. The projection's own point call does not clip, which is
      // why this asks `projectVisible` rather than `project`.
      if (!world) return
      this.resolved.push({ id, ownId, key, kind: 'point', world, ...common(annotation) })
    })

    features.forEach((annotation, i) => {
      const ownId = annotation?.id
      const id = ownId ?? `feature-${i}`
      const key = keyFor(id)
      const state = wanted(ownId, key)
      if (!state) return
      if (!annotation?.key) {
        warn(state, `annotations.features[${i}] has no "key" to attach to`)
        return
      }
      const world = this.access.anchorFor(annotation.key)
      if (!world) {
        // Worth saying: a key that matches nothing is the silent failure this
        // whole diagnostics philosophy exists for. Drilling into a level where
        // the key legitimately does not exist reports it the same way, which is
        // the honest reading of "your annotation is not on this map".
        warn(
          state,
          `annotations.features[${i}] key "${annotation.key}" matches no feature on this map, so nothing was drawn for it`,
        )
        return
      }
      this.resolved.push({
        id,
        ownId,
        key,
        kind: 'feature',
        world,
        d: annotation.outline ? (this.outlinePath(annotation.key) ?? undefined) : undefined,
        stroke: outlineStroke(annotation.outline),
        fill: 'none',
        ...common(annotation),
      })
    })

    areas.forEach((annotation, i) => {
      const ownId = annotation.id
      const id = ownId ?? `area-${i}`
      const key = keyFor(id)
      const state = wanted(ownId, key)
      if (!state) return
      const geometry = annotation.geometry ?? boundsToPolygon(annotation.bounds)
      if (!geometry) {
        warn(
          state,
          `annotations.areas[${i}] needs "bounds" ([west, south, east, north]) or a GeoJSON "geometry"`,
        )
        return
      }
      const d = this.viewport.path?.(geometry as never) || null
      const centre = this.viewport.path?.centroid(geometry as never)
      if (!d || !centre || !Number.isFinite(centre[0])) return

      this.resolved.push({
        id,
        ownId,
        key,
        kind: 'area',
        world: [centre[0], centre[1]],
        d,
        fill: annotation.fill ?? 'var(--_apexmaps-focus, #2563eb)',
        fillOpacity: annotation.fillOpacity ?? 0.12,
        stroke: annotation.stroke ?? { color: 'var(--_apexmaps-focus, #2563eb)', width: 1.5 },
        ...common(annotation),
      })
    })

    this.reconcile()
    this.count = this.resolved.filter((item) => !this.entries.get(item.key)?.leaving).length
  }

  /**
   * Draw. World-space shapes are written once per resolve; screen-space parts
   * are moved per camera change, exactly as labels are, because the candidate
   * set is small and pre-resolved.
   */
  layout(): void {
    this.drawRegions()
    this.drawOverlay()
  }

  /**
   * Hand each resolved item its entry, keeping the nodes of any key that is
   * still there, and take down the nodes of every key that is not.
   */
  private reconcile(): void {
    const next = new Map<string, Entry>()
    for (const item of this.resolved) {
      const entry = this.entries.get(item.key)
      if (entry) {
        entry.item = item
        // Rebuilt on the next layout: the item may differ in more than its
        // position (new options, or a new outline after a projection change).
        entry.parts = null
        next.set(item.key, entry)
      } else {
        const entering = item.ownId !== undefined && this.pendingEnter.has(item.ownId)
        const created: Entry = {
          item,
          group: null,
          parts: null,
          region: null,
          entering,
          leaving: false,
          timer: null,
        }
        if (entering) this.enteringEntries.add(created)
        next.set(item.key, created)
      }
    }
    for (const [key, entry] of this.entries) {
      if (!next.has(key)) this.discard(entry)
    }
    this.entries = next
    this.pendingEnter.clear()
    this.regionsDirty = true
    if (this.enteringEntries.size) this.scheduleEnter()
  }

  /**
   * Take the enter class off once the entering nodes have painted a frame at
   * opacity 0, so the transition to 1 has a start value to run from.
   *
   * Two frames, not one. A node added in a task rather than in a frame callback
   * has its style first computed after the next frame's callbacks run, so
   * removing the class in that first callback would leave the browser only the
   * end value, and the annotation would appear with no fade.
   */
  private scheduleEnter(): void {
    if (this.enterRaf !== null || typeof requestAnimationFrame !== 'function') return
    this.enterRaf = requestAnimationFrame(() => {
      this.enterRaf = requestAnimationFrame(() => {
        this.enterRaf = null
        for (const entry of this.enteringEntries) {
          entry.entering = false
          entry.group?.classList.remove(ENTERING)
          entry.region?.classList.remove(ENTERING)
        }
        this.enteringEntries.clear()
      })
    })
  }

  /** Start an entry's exit, or end it at once when there is nothing to fade. */
  private leave(entry: Entry): void {
    const ms = this.fadeMs()
    if (ms <= 0 || !(entry.group?.isConnected || entry.region?.isConnected)) {
      this.drop(entry)
      return
    }
    entry.leaving = true
    // Still entering is fine: swapping the class fades it from wherever the
    // enter had got to.
    entry.entering = false
    this.enteringEntries.delete(entry)
    for (const node of [entry.group, entry.region]) {
      node?.classList.remove(ENTERING)
      node?.classList.add(EXITING)
    }
    // A timer rather than `transitionend`, which never fires for a zero
    // duration, for a node that is culled mid-fade, or in a hidden tab.
    entry.timer = setTimeout(() => {
      entry.timer = null
      this.drop(entry)
    }, ms)
  }

  /** Bring a leaving entry back where it is, fading up from its current opacity. */
  private revive(entry: Entry): void {
    entry.leaving = false
    if (entry.timer !== null) clearTimeout(entry.timer)
    entry.timer = null
    entry.group?.classList.remove(EXITING)
    entry.region?.classList.remove(EXITING)
  }

  /** Remove an entry for good, nodes and all. */
  private drop(entry: Entry): void {
    const key = entry.item.key
    if (this.entries.get(key) !== entry) return
    this.discard(entry)
    this.entries.delete(key)
    this.resolved = this.resolved.filter((item) => item.key !== key)
  }

  private drawRegions(): void {
    const host = this.renderer.regions()
    if (!host) return
    if (!this.regionGroup) {
      this.regionGroup = svg('g', {
        class: 'apexmaps-annotation-regions',
        // Editorial overlay, never a hit target: see the module note.
        'pointer-events': 'none',
      })
    }
    if (this.regionGroup.parentNode !== host) {
      host.appendChild(this.regionGroup)
      this.regionsDirty = true
    }
    if (!this.regionsDirty) return
    this.regionsDirty = false

    let previous: Element | null = null
    for (const item of this.resolved) {
      const entry = this.entries.get(item.key)
      if (!entry) continue
      if (!item.d) {
        remove(entry.region)
        entry.region = null
        continue
      }
      const attrs = regionAttrs(item, entry)
      if (entry.region) writeAttrs(entry.region, attrs)
      else entry.region = svg('path', attrs)
      previous = place(this.regionGroup, entry.region, previous)
    }
  }

  private drawOverlay(): void {
    const host = this.renderer.overlay()
    if (!host) return
    if (!this.overlayGroup) {
      this.overlayGroup = svg('g', {
        class: 'apexmaps-annotations',
        'pointer-events': 'none',
      })
    }
    if (this.overlayGroup.parentNode !== host) host.appendChild(this.overlayGroup)
    this.reserved = []

    let previous: Element | null = null
    for (const item of this.resolved) {
      const entry = this.entries.get(item.key)
      if (!entry) continue
      const [sx, sy] = this.viewport.worldToScreen(item.world)
      // Cull generously offscreen: a chip anchored just outside the plot still
      // has ink inside it.
      if (
        !Number.isFinite(sx) ||
        !Number.isFinite(sy) ||
        sx < -200 ||
        sy < -200 ||
        sx > this.viewport.width + 200 ||
        sy > this.viewport.height + 200
      ) {
        // Out of the layer rather than destroyed, so it comes back as the same
        // node when the camera brings it back.
        remove(entry.group)
        continue
      }

      if (!entry.group) {
        entry.group = svg('g', { class: groupClass(entry), dataset: { annotation: item.id } })
      }
      if (!entry.parts) {
        // A resolve handed the entry a new item: rebuild its children, and
        // rewrite the two attributes the group's own identity comes from.
        writeAttrs(entry.group, { class: groupClass(entry), 'data-annotation': item.id })
        empty(entry.group)
        entry.parts = this.buildParts(entry.group, item, sx, sy)
      } else if (entry.parts.sx !== sx || entry.parts.sy !== sy) {
        moveParts(entry.parts, sx, sy)
      }

      const box = chipBox(entry.parts)
      // A leaving chip is still drawn but claims nothing, so the labels it was
      // holding off come back with this frame rather than after the fade.
      if (box && !entry.leaving) this.reserved.push(box)
      previous = place(this.overlayGroup, entry.group, previous)
    }
  }

  /**
   * Draw the marker, the chip and the connector for an anchor at `[sx, sy]`,
   * keeping a handle on each node so later frames only move them.
   */
  private buildParts(group: SVGGElement, item: Resolved, sx: number, sy: number): Parts {
    const parts: Parts = {
      marker: null,
      connector: null,
      chip: null,
      text: null,
      spans: [],
      geometry: null,
      sx,
      sy,
    }

    const marker = item.marker
    const markerSize = marker?.size ?? DEFAULT_MARKER_SIZE
    const showMarker = !!marker && marker.show !== false
    if (showMarker) {
      const shape = (marker.shape ?? 'circle') as MarkerShape
      parts.marker = svg('path', {
        class: 'apexmaps-annotation-marker',
        d: markerPath(shape, markerSize),
        transform: `translate(${sx},${sy})`,
        fill: marker.fill ?? 'var(--_apexmaps-focus, #2563eb)',
        stroke: marker.stroke?.color ?? '#ffffff',
        'stroke-width': marker.stroke?.width ?? 1.5,
      })
      group.appendChild(parts.marker)
    }

    if (item.label?.text) this.buildLabel(group, item, parts, showMarker ? markerSize : 0)
    return parts
  }

  /**
   * Draw the chip and its connector.
   *
   * The box the chip occupies is what the label engine avoids, so it is
   * measured the same approximate way labels measure themselves. Measuring
   * properly would need a reflow per annotation, which is the per-frame cost
   * the whole layout is built to avoid, and being a few pixels generous only
   * makes labels yield slightly more. The measure is taken here, once per
   * resolve, rather than on every frame the chip moves.
   */
  private buildLabel(group: SVGGElement, item: Resolved, parts: Parts, markerSize: number): void {
    const label = item.label
    if (!label?.text) return
    const { sx, sy } = parts

    const fontSize = label.fontSize ?? DEFAULT_FONT_SIZE
    const padding = label.padding ?? DEFAULT_PADDING
    const bare = label.background === 'none'
    const lines = String(label.text).split('\n')
    // Unset by default, so the chip inherits the chart's font as it always has.
    const fontFamily = label.fontFamily || undefined
    const textWidth = lines.reduce(
      (max, line) => Math.max(max, estimateTextWidth(line, fontSize, fontFamily)),
      0,
    )
    const lineHeight = fontSize * 1.25
    const width = textWidth + padding * 2
    const height = lineHeight * lines.length + padding * 2

    // A pin's ink is above its tip, so the gap has to clear the ink and not
    // just the anchor.
    const anchorClearance =
      markerSize > 0
        ? (isPointAnchored((item.marker?.shape ?? 'circle') as MarkerShape)
            ? markerSize * 1.9
            : markerSize / 2) + 3
        : 0
    const gap = anchorClearance + DEFAULT_GAP
    const [dx, dy] = offsetFor(label.position ?? 'top', gap, width, height)
    const geometry: ChipGeometry = {
      dx,
      dy,
      offsetX: label.offsetX ?? 0,
      offsetY: label.offsetY ?? 0,
      width,
      height,
      lineHeight,
      lineCount: lines.length,
    }
    parts.geometry = geometry
    const [cx, cy] = chipCentre(geometry, sx, sy)

    const connector = item.connector
    const wantsConnector = connector === true || (!!connector && typeof connector === 'object')
    if (wantsConnector) {
      const spec = typeof connector === 'object' ? connector : {}
      parts.connector = svg('line', {
        class: 'apexmaps-annotation-connector',
        x1: sx,
        y1: sy,
        x2: cx,
        y2: cy,
        stroke: spec.color ?? 'var(--_apexmaps-fg-muted, #6b7280)',
        'stroke-width': spec.width ?? 1,
        'stroke-dasharray': spec.dashArray ?? '3 2',
      })
      group.appendChild(parts.connector)
    }

    if (!bare) {
      parts.chip = svg('rect', {
        class: 'apexmaps-annotation-chip',
        x: cx - width / 2,
        y: cy - height / 2,
        width,
        height,
        rx: label.borderRadius ?? 3,
        fill: label.background ?? 'var(--_apexmaps-surface, #ffffff)',
        stroke: label.borderColor ?? 'var(--_apexmaps-border, rgba(0,0,0,0.12))',
        'stroke-width': label.borderWidth ?? 1,
      })
      group.appendChild(parts.chip)
    }

    const text = svg('text', {
      class: 'apexmaps-annotation-text',
      x: cx,
      // Multi-line text hangs from the first baseline, so the block is raised
      // by half its own extra height to stay centred on the anchor.
      y: textY(geometry, cy),
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'font-size': fontSize,
      'font-weight': label.fontWeight ?? 500,
      fill: label.color ?? 'var(--_apexmaps-fg, currentColor)',
    })
    if (fontFamily) text.setAttribute('font-family', fontFamily)

    lines.forEach((line, i) => {
      const tspan = svg('tspan', { x: cx, text: line })
      if (i > 0) tspan.setAttribute('dy', String(lineHeight))
      text.appendChild(tspan)
      parts.spans.push(tspan)
    })

    if (bare) {
      // Without a chip, the halo is what keeps editorial text readable over an
      // arbitrary fill. Same paint-order trick the label engine uses.
      text.setAttribute('paint-order', 'stroke')
      text.setAttribute('stroke', 'rgba(255,255,255,0.85)')
      text.setAttribute('stroke-width', '2.5')
      text.setAttribute('stroke-linejoin', 'round')
    }

    group.appendChild(text)
    parts.text = text
  }

  private outlinePath(key: string): string | null {
    const feature = this.access.featureFor(key)
    return feature ? this.viewport.pathFor(feature) : null
  }

  /** Take an entry's nodes down, and cancel anything it still had pending. */
  private discard(entry: Entry): void {
    remove(entry.group)
    remove(entry.region)
    entry.group = null
    entry.region = null
    entry.parts = null
    if (entry.timer !== null) clearTimeout(entry.timer)
    entry.timer = null
    this.enteringEntries.delete(entry)
  }

  destroy(): void {
    for (const entry of this.entries.values()) this.discard(entry)
    this.entries.clear()
    this.pendingEnter.clear()
    if (this.enterRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.enterRaf)
    }
    this.enterRaf = null
    if (this.overlayGroup?.parentNode) this.overlayGroup.parentNode.removeChild(this.overlayGroup)
    if (this.regionGroup?.parentNode) this.regionGroup.parentNode.removeChild(this.regionGroup)
    this.overlayGroup = null
    this.regionGroup = null
    this.resolved = []
    this.reserved = []
    this.count = 0
    this.regionsDirty = true
  }
}

/**
 * Put `node` in `parent` straight after `previous`, or first for null, and
 * return it as the next `previous`. Walking the items in order with this keeps
 * paint order equal to declaration order, and costs one comparison per node
 * once the order is settled.
 */
function place(parent: Element, node: Element, previous: Element | null): Element {
  const slot = previous ? previous.nextSibling : parent.firstChild
  if (slot !== node) parent.insertBefore(node, slot)
  return node
}

/**
 * Set every attribute in `attrs` and remove the ones it leaves empty, so a node
 * kept from an earlier resolve ends up as a fresh one from `svg()` would.
 */
function writeAttrs(el: Element, attrs: Attrs): void {
  for (const [name, value] of Object.entries(attrs)) {
    if (value == null || value === false) el.removeAttribute(name)
    else el.setAttribute(name, String(value))
  }
}

/** The lifecycle class an entry's nodes carry, if any, with its leading space. */
function stateClass(entry: Entry): string {
  return entry.leaving ? ` ${EXITING}` : entry.entering ? ` ${ENTERING}` : ''
}

function groupClass(entry: Entry): string {
  const item = entry.item
  return `apexmaps-annotation apexmaps-annotation--${item.kind}${
    item.className ? ` ${item.className}` : ''
  }${stateClass(entry)}`
}

/** Flat, so `svg()` and `writeAttrs` read it identically. */
function regionAttrs(item: Resolved, entry: Entry): Attrs {
  return {
    class: `apexmaps-annotation-area${item.className ? ` ${item.className}` : ''}${stateClass(entry)}`,
    d: item.d,
    fill: item.fill ?? 'none',
    'fill-opacity': item.fillOpacity ?? 1,
    stroke: item.stroke?.color ?? 'none',
    'stroke-width': item.stroke?.width ?? 1,
    'stroke-dasharray': item.stroke?.dashArray,
    // Keeps an outline's weight honest at any zoom, the same rule feature
    // borders follow.
    'vector-effect': 'non-scaling-stroke',
    'data-annotation': item.id,
  }
}

/**
 * Where a chip's centre lands for an anchor at `[sx, sy]`. The sum is taken in
 * the same order on every frame, so a moved chip and a freshly built one agree
 * to the last bit.
 */
function chipCentre(g: ChipGeometry, sx: number, sy: number): [number, number] {
  return [sx + g.dx + g.offsetX, sy + g.dy + g.offsetY]
}

function textY(g: ChipGeometry, cy: number): number {
  return cy - (g.lineHeight * (g.lineCount - 1)) / 2
}

/** Move an annotation's children to a new anchor, writing only coordinates. */
function moveParts(parts: Parts, sx: number, sy: number): void {
  parts.sx = sx
  parts.sy = sy
  parts.marker?.setAttribute('transform', `translate(${sx},${sy})`)
  const g = parts.geometry
  if (!g) return
  const [cx, cy] = chipCentre(g, sx, sy)
  if (parts.connector) {
    parts.connector.setAttribute('x1', String(sx))
    parts.connector.setAttribute('y1', String(sy))
    parts.connector.setAttribute('x2', String(cx))
    parts.connector.setAttribute('y2', String(cy))
  }
  if (parts.chip) {
    parts.chip.setAttribute('x', String(cx - g.width / 2))
    parts.chip.setAttribute('y', String(cy - g.height / 2))
  }
  if (parts.text) {
    parts.text.setAttribute('x', String(cx))
    parts.text.setAttribute('y', String(textY(g, cy)))
  }
  for (const span of parts.spans) span.setAttribute('x', String(cx))
}

/** The screen box a chip occupies where its parts were last placed. */
function chipBox(parts: Parts): ReservedBox | null {
  const g = parts.geometry
  if (!g) return null
  const [cx, cy] = chipCentre(g, parts.sx, parts.sy)
  return {
    x0: cx - g.width / 2,
    y0: cy - g.height / 2,
    x1: cx + g.width / 2,
    y1: cy + g.height / 2,
  }
}

function common(annotation: {
  label?: AnnotationLabel | string
  marker?: AnnotationMarker
  connector?: AnnotationConnector
  className?: string
}): Pick<Resolved, 'label' | 'marker' | 'connector' | 'className'> {
  return {
    label: normalizeLabel(annotation.label),
    marker: annotation.marker ?? null,
    connector: annotation.connector,
    className: annotation.className,
  }
}

/** `label: 'text'` is the shorthand almost every annotation actually wants. */
function normalizeLabel(label: AnnotationLabel | string | undefined): AnnotationLabel | null {
  if (label == null) return null
  return typeof label === 'string' ? { text: label } : label
}

function outlineStroke(outline: FeatureAnnotation['outline']): StrokeOptions | undefined {
  if (!outline) return undefined
  const base: StrokeOptions = { color: 'var(--_apexmaps-focus, #2563eb)', width: 2 }
  return outline === true ? base : { ...base, ...outline }
}

/**
 * Where the chip sits relative to the anchor.
 *
 * `'top'` is the default because a chip below an anchor covers the place the
 * anchor is pointing at more often than not: labels read upward on a map.
 */
function offsetFor(
  position: NonNullable<AnnotationLabel['position']>,
  gap: number,
  width: number,
  height: number,
): [number, number] {
  switch (position) {
    case 'bottom':
      return [0, gap + height / 2]
    case 'left':
      return [-(gap + width / 2), 0]
    case 'right':
      return [gap + width / 2, 0]
    case 'center':
      return [0, 0]
    case 'top':
    default:
      return [0, -(gap + height / 2)]
  }
}

/**
 * `[west, south, east, north]` to a closed polygon.
 *
 * Wound **clockwise** in lon/lat, which is what `d3-geo` reads as "the inside is
 * this box". The other winding asks for the whole sphere minus the box, which
 * fills the map and leaves the region as a hole. Same convention as `geo.view.fit`
 * and ingested geometry, and it has cost this project enough mistakes to be worth
 * repeating at every site.
 */
function boundsToPolygon(bounds: BBox4 | undefined) {
  if (!bounds || bounds.length !== 4 || bounds.some((n) => !Number.isFinite(n))) return null
  const [west, south, east, north] = bounds
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        [west, south],
        [west, north],
        [east, north],
        [east, south],
        [west, south],
      ],
    ],
  }
}

function isLonLat(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  )
}

function describe(value: unknown): string {
  if (value == null) return String(value)
  return Array.isArray(value) ? `[${value.join(', ')}]` : typeof value
}
