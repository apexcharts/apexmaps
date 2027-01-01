/**
 * Arc series: connections between places.
 *
 * The mark for airline routes, submarine cables, trade, migration and remittance
 * flows. Two things make this series either credible or embarrassing, and both are
 * handled here rather than left to the caller:
 *
 * 1. **Geodesics, on by default.** The shortest path between two places is a great
 *   circle, not a straight line on a projected map. A Tokyo to New York route
 *   really does arc over the Arctic, and drawing the straight line misstates both
 *   the path and its length.
 * 2. **Antimeridian crossings.** A Tokyo to Los Angeles arc must leave the right
 *   edge of the map and re-enter at the left, not streak backwards across the
 *   whole world. Emitting the arc as a lon/lat LineString and letting d3-geo cut
 *   it is what makes that correct for free, in every projection.
 *
 * Endpoints may be `[lon, lat]` pairs or geometry keys, so "route network between
 * these airports" and "trade between these countries" are both one line of config.
 *
 * @module series/Arc
 */

import { featuresByKey, joinFields } from '../data/Join'
import { bezierArc, greatCircleLine, greatCircleMidpoint } from '../geo/Geodesic'
import { createScale, Scale } from '../scales/Scale'
import { createSizeScale, SizeScale } from '../scales/SizeScale'
import type { Viewport } from '../geo/Viewport'
import { projectVisible, regionAnchor, routeAnchor } from '../geo/Placement'
import type {
  ArcDatum,
  ArcSeriesOptions,
  LonLat,
  MarkItem,
  NormalizedFeature,
  NormalizedGeo,
  WorldPoint,
} from '../types'
import type { PathSpec } from '../renderers/SvgRenderer'
import { readNumber, readText, readLonLat } from './accessors'
import { resolveFlow } from './flow'
import { FLOW_BUDGET } from '../utils/motion'

const DEFAULT_COLOR = '#775DD0'
const DEFAULT_WIDTH_RANGE: [number, number] = [0.75, 6]

export interface ArcItem extends MarkItem {
  from: LonLat
  to: LonLat
  /** Path data in world space, rebuilt whenever the projection changes. */
  d: string
  width: number
  fromLabel?: string
  toLabel?: string
}

export class ArcSeries {
  static readonly type = 'arc' as const
  static readonly kind = 'paths' as const

  readonly type = 'arc' as const
  readonly kind = 'paths' as const
  readonly config: ArcSeriesOptions
  readonly index: number
  readonly id: string
  readonly warnings: string[] = []

  readonly items: ArcItem[] = []
  readonly widthScale: SizeScale
  readonly colorScale: Scale | null = null
  /**
   * Class indices switched off from the legend.
   *
   * A muted class hides its routes rather than greying them, which is the
   * opposite of what a choropleth does with the same click, and for a reason: a
   * choropleth cannot remove a country, so it can only drain the colour out of
   * it, while a route is nothing but the datum. Fourteen grey lines left behind
   * would be the clutter the reader clicked to get rid of.
   */
  readonly mutedClasses = new Set<number>()

  constructor({
    config,
    geo,
    index,
    viewport,
    palette,
  }: {
    config: ArcSeriesOptions
    geo: NormalizedGeo
    index: number
    viewport: Viewport
    /**
     * The theme's categorical palette: the default for an ordinal colour scale.
     * Absent: built in. Arcs keep their own single colour.
     */
    palette?: readonly string[]
  }) {
    this.config = config
    this.index = index
    this.id = `s${index}`

    const rows = (config.data ?? []) as readonly ArcDatum[]
    // Keyed the way a bubble or marker join keys geometry, so `joinBy` means the
    // same thing on every series. Only its geometry side applies: an endpoint is
    // already the key, so there is no data field to read it from.
    const byKey = featuresByKey(geo.features, joinFields(config.joinBy).geo)
    const valueField = config.valueField ?? 'value'

    const values: (number | null)[] = []
    let unresolved = 0

    const resolved: Omit<ArcItem, 'd' | 'width'>[] = []
    rows.forEach((datum, i) => {
      const from = this.resolveEndpoint(datum.from, byKey)
      const to = this.resolveEndpoint(datum.to, byKey)
      if (!from || !to) {
        unresolved++
        return
      }

      const value = readNumber(datum, valueField)
      values.push(value)

      resolved.push({
        key: String(readText(datum, 'id') ?? `${this.id}-${i}`),
        name: readText(datum, 'name'),
        value,
        datum,
        from: from.lonLat,
        to: to.lonLat,
        fromLabel: from.label,
        toLabel: to.label,
        // Anchor tooltips at the arc midpoint rather than an endpoint, which is
        // where a reader's pointer actually is when they hover a long route.
        anchor: undefined,
      })
    })

    if (unresolved) {
      this.warnings.push(
        `${unresolved} arc datum(s) had an endpoint that could not be resolved: use [lon, lat] pairs, or geometry keys that exist in the current map`,
      )
    }

    this.widthScale = createSizeScale(values, {
      range: DEFAULT_WIDTH_RANGE,
      // Line width reads linearly, unlike circle area, so a linear default is
      // correct here where it would be wrong for bubbles.
      scale: 'linear',
      ...config.width,
    })
    this.warnings.push(...this.widthScale.warnings)

    if (config.colorScale) {
      this.colorScale = createScale(values, config.colorScale, { categorical: palette })
      this.warnings.push(...this.colorScale.warnings)
    }

    if (config.curvature && config.geodesic !== false) {
      this.warnings.push(
        'curvature bends the arc away from the true great circle, so it is decorative rather than geographic. Set geodesic: false to acknowledge that, or curvature: 0 to keep the real path.',
      )
    }

    this.items = resolved.map((item) => ({
      ...item,
      d: '',
      width: this.widthScale.radius(item.value) ?? DEFAULT_WIDTH_RANGE[0],
    }))

    this.reproject(viewport)

    // Heaviest arcs last so the important flows are not buried under thin ones.
    this.items.sort((a, b) => (a.value ?? 0) - (b.value ?? 0))
  }

  /**
   * Rebuild path data. Called on construction and after any projection change,
   * because arc geometry is projection-dependent while its endpoints are not.
   */
  reproject(viewport: Viewport): void {
    const curvature = this.config.curvature ?? 0
    const geodesic = this.config.geodesic !== false

    for (const item of this.items) {
      if (geodesic && curvature <= 0) {
        // Hand d3-geo a lon/lat LineString so its clipping and antimeridian
        // cutting apply. This is what makes trans-Pacific arcs render correctly.
        item.d = viewport.path?.(greatCircleLine(item.from, item.to)) ?? ''
      } else {
        // Both of the other models are chords through screen space, so both are
        // built from projected endpoints, and `bezierArc` with no curvature is the
        // straight line.
        //
        // Building it here rather than handing d3-geo a two-point LineString is
        // the whole point of this branch: d3-geo resamples a line segment along
        // the great circle between its ends, so the naive straight line comes back
        // as the geodesic to within the resampling tolerance, which is under a
        // pixel. It is also why this is the one path model that streaks across the
        // map instead of being cut at the antimeridian, and a straight line that
        // does not do that would not be the thing `geodesic: false` promises.
        //
        // An end behind a globe's horizon has no place on screen to draw a chord
        // to: projecting it anyway lands on the mirror image of the place.
        const a = projectVisible(viewport, item.from)
        const b = projectVisible(viewport, item.to)
        item.d = a && b ? bezierArc(a, b, curvature) : ''
      }

      // On the great-circle midpoint, or where the drawn stroke comes nearest
      // it when the midpoint is behind a globe's horizon (see `routeAnchor`). A
      // route with nothing drawn has nothing to point at.
      const midpoint = greatCircleMidpoint(item.from, item.to)
      item.anchor = item.d
        ? (routeAnchor(viewport, [item.from, midpoint, item.to], 1) ?? undefined)
        : undefined
    }
  }

  itemAt(index: number): ArcItem | undefined {
    return this.items[index]
  }

  colorFor(item: ArcItem): string {
    if (this.colorScale) return this.colorScale.color(item.value)
    return this.config.color ?? DEFAULT_COLOR
  }

  /** Whether the legend has switched off the class this route falls in. */
  isMuted(item: ArcItem): boolean {
    if (!this.mutedClasses.size || !this.colorScale || item.value == null) return false
    return this.mutedClasses.has(this.colorScale.classIndex(item.value))
  }

  paths(): PathSpec[] {
    const out: PathSpec[] = []
    this.items.forEach((item, i) => {
      if (!item.d || this.isMuted(item)) return
      const stroke = this.colorFor(item)
      out.push({
        key: item.key,
        item: i,
        d: item.d,
        stroke,
        width: item.width,
        opacity: this.config.opacity ?? 0.75,
        dashArray: this.config.stroke?.dashArray,
        flow: resolveFlow(this.config.flow, {
          key: item.key,
          width: item.width,
          color: stroke,
        }),
      })
    })
    return out
  }

  /** Endpoint dots, drawn as screen-space symbols so they keep a constant size. */
  endpoints(viewport: Viewport): {
    key: string
    item: number
    world: WorldPoint
    radius: number
    fill: string
  }[] {
    if (!this.config.endpoints?.show) return []
    const radius = this.config.endpoints.radius ?? 2.5
    const fill = this.config.endpoints.color ?? this.config.color ?? DEFAULT_COLOR

    // Deduplicate: a hub airport appears in every route it serves, and stacking
    // 80 identical dots on it is wasted DOM and a darker blob than intended.
    const seen = new Map<string, WorldPoint>()
    this.items.forEach((item) => {
      // A hidden route leaves no dots behind, or a legend click would empty the
      // map of lines and keep the endpoints of the routes it removed.
      if (this.isMuted(item)) return
      for (const lonLat of [item.from, item.to]) {
        const key = `${lonLat[0].toFixed(4)},${lonLat[1].toFixed(4)}`
        if (seen.has(key)) continue
        const world = projectVisible(viewport, lonLat)
        if (world) seen.set(key, world)
      }
    })

    return [...seen.entries()].map(([key, world], i) => ({
      key: `end-${key}`,
      item: i,
      world,
      radius,
      fill,
    }))
  }

  legendTitle(): string | undefined {
    return this.config.name
  }

  /**
   * Switch a legend class off, or back on. Returns the new muted state.
   *
   * A series with no `colorScale` has no classes and no swatches, so there is
   * nothing to toggle and the legend does not offer it.
   */
  toggleClass(classIndex: number): boolean {
    if (!this.colorScale) return false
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

  describe(item: ArcItem): string {
    const route = item.name ?? [item.fromLabel, item.toLabel].filter(Boolean).join(' to ')
    if (item.value == null) return route || item.key
    return `${route || item.key}, ${Number.isInteger(item.value) ? item.value.toLocaleString() : item.value.toFixed(2)}`
  }

  advise(): string[] {
    const notes: string[] = []
    if (this.items.length > 400 && (this.config.opacity ?? 0.75) > 0.5) {
      notes.push(
        `${this.items.length} arcs will read as a hairball at full opacity. Lower series opacity, or aggregate origin-destination pairs before plotting.`,
      )
    }
    if (this.config.flow && this.items.length > FLOW_BUDGET) {
      notes.push(
        `${this.items.length} arcs is past the flow budget of ${FLOW_BUDGET}, so the beads are painted along each route but do not travel. Aggregate the pairs, or accept a dotted route.`,
      )
    }
    return notes
  }

  /** Resolve an endpoint that may be coordinates or a geometry key. */
  private resolveEndpoint(
    value: unknown,
    byKey: Map<string, NormalizedFeature[]>,
  ): { lonLat: LonLat; label?: string } | null {
    const coords = readLonLat(value)
    if (coords) return { lonLat: coords }

    if (typeof value === 'string') {
      const group = byKey.get(value)
      // A key several features share resolves to the last of them, as a bubble's
      // centroid does.
      const feature = group?.[group.length - 1]
      if (!feature) return null
      // The region's largest part, so a route to France ends in France and not
      // at the point between the mainland and French Guiana.
      const lonLat = regionAnchor(feature.geometry)
      if (!Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) return null
      return { lonLat, label: feature.name ?? value }
    }

    return null
  }
}
