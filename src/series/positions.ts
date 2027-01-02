/**
 * Where a point series' rows go: their own `lon`/`lat`, or the region they join.
 *
 * Shared by the bubble and spike series, which place a row by the same rule
 * and differ only in what they stand on it. Explicit coordinates win; a row
 * without them is joined to a feature and placed on its region anchor, so
 * "revenue by country" needs no coordinates at all. The join is only paid for
 * when some row lacks coordinates.
 *
 * Positions come back as lon/lat, never projected, so a series can reproject
 * them after a projection change or a turn of the globe without joining again,
 * and can decide for itself what a place behind the horizon means: a bubble
 * there is hidden, while a radial spike's tip may still rise into view.
 *
 * @module series/positions
 */

import { resolveJoin } from '../data/Join'
import type { JoinResult } from '../data/Join'
import { regionAnchor } from '../geo/Placement'
import type { Viewport } from '../geo/Viewport'
import type { BubbleDatum, JoinSpec, LonLat, NormalizedGeo } from '../types'

export interface RowPositions {
  /** One entry per row, in row order: where it goes, or null when nowhere. */
  positions: (LonLat | null)[]
  /** The join, when some row needed one. */
  join: JoinResult | null
  /** Rows with neither coordinates nor a region the projection can place. */
  missing: number
}

export function rowPositions({
  rows,
  geo,
  viewport,
  joinBy,
  fuzzyJoin,
}: {
  rows: readonly BubbleDatum[]
  geo: NormalizedGeo
  viewport: Viewport
  joinBy?: JoinSpec
  fuzzyJoin?: boolean
}): RowPositions {
  const needsJoin = rows.some((d) => !lonLatOf(d))
  const join =
    needsJoin && rows.length
      ? resolveJoin({
          features: geo.features,
          data: rows,
          joinBy,
          geoKeyField: geo.keyField,
          fuzzy: !!fuzzyJoin,
        })
      : null

  const anchorByDatum = new Map<unknown, LonLat>()
  if (join) {
    for (const feature of geo.features) {
      const datum = join.byFeatureIndex.get(feature.index)
      if (datum == null) continue
      // Anchor in lon/lat, so the mark survives a projection change, and on
      // the region's largest part, so it sits where the region's label does.
      const lonLat = regionAnchor(feature.geometry)
      // A region the projection cannot place at all has no position. One that
      // is only behind a globe right now keeps its lon/lat, so the mark
      // appears once the region turns into view instead of never.
      if (!viewport.project(lonLat)) continue
      anchorByDatum.set(datum, lonLat)
    }
  }

  let missing = 0
  const positions = rows.map((datum) => {
    const lonLat = lonLatOf(datum) ?? anchorByDatum.get(datum) ?? null
    if (!lonLat) missing++
    return lonLat
  })
  return { positions, join, missing }
}

/** Accepts `lon`/`lat`, or `lng`/`lat`, the other spelling common in location data. */
export function lonLatOf(datum: BubbleDatum): LonLat | null {
  if (!datum || typeof datum !== 'object') return null
  const lon =
    typeof datum.lon === 'number' ? datum.lon : typeof datum.lng === 'number' ? datum.lng : null
  const lat = typeof datum.lat === 'number' ? datum.lat : null
  if (lon == null || lat == null) return null
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  return [lon, lat]
}
