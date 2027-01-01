/**
 * Where a point mark goes: whether a place is on the visible face of the map at
 * all, and which point stands for a region when a mark is joined to one.
 *
 * Both exist because the obvious primitive gets it wrong in a way that still
 * draws something plausible, which is the worst kind of wrong on a map.
 *
 * **Visibility.** A d3 projection's point call applies no clip angle: only the
 * path stream clips. On an orthographic globe a place behind the planet
 * therefore projects straight through the sphere and lands, mirrored, on the
 * visible face, and a gnomonic map returns a finite point for anything on the
 * near hemisphere however far past its 60 degree clip it is. Outlines and
 * routes go through the path generator and are cut at the horizon; a point mark
 * has to ask here instead.
 *
 * `Viewport.project` is left answering for hidden places on purpose. A camera
 * move to the far side measures its target before the sphere turns, and framing
 * needs a world point for a place that is not on screen yet.
 *
 * **Region anchors.** The centroid of a whole MultiPolygon is a point between
 * its parts, not a point in the region: French Guiana pulls France's to northern
 * Spain, and Norway's and Japan's islands pull theirs out to sea. A joined mark
 * belongs on the region's body, the same rule `labelAnchor` follows for the
 * region's label.
 *
 * @module geo/Placement
 */

import { geoArea, geoCentroid, geoDistance, geoInterpolate } from 'd3-geo'
import type { Geometry } from 'geojson'
import type { Viewport } from './Viewport'
import type { GeoProjection } from './Projections'
import type { LonLat, WorldPoint } from '../types'

const RAD = Math.PI / 180

/**
 * Whether a place is inside the projection's clip circle, so a mark there is
 * on the map rather than behind it.
 *
 * The test is the one d3's circle clip uses for geometry: compare the place's
 * angular distance from the centre of the view, the point the projection's
 * rotation brings to the front, with the clip angle. Reading the rotation off the projection rather
 * than the viewport keeps the answer right inside `Viewport.underRotation`, and
 * the roll angle needs no special case because a roll turns the view about its
 * own centre and moves nothing nearer to or further from it.
 *
 * A projection with no clip angle (every flat map, and composites such as
 * Albers USA) hides nothing this way, so everything it can project is visible.
 */
export function onVisibleFace(projection: GeoProjection | null, lonLat: LonLat): boolean {
  if (!projection || typeof projection.clipAngle !== 'function') return true
  const clip = projection.clipAngle()
  if (typeof clip !== 'number' || !(clip > 0)) return true
  const angles = typeof projection.rotate === 'function' ? projection.rotate() : null
  const face = faceFor(angles?.[0] ?? 0, angles?.[1] ?? 0, clip)
  const lat = lonLat[1] * RAD
  // The angular distance from the centre of the view by the spherical law of
  // cosines, the same comparison the pixel series makes for its dots, so a dot
  // and a marker at one place are hidden at exactly the same rotation.
  return (
    face.sin0 * Math.sin(lat) + face.cos0 * Math.cos(lat) * Math.cos((lonLat[0] - face.lon0) * RAD) >=
    face.edge
  )
}

/** The view centre and clip edge a visibility test compares against. */
interface Face {
  lambda: number
  phi: number
  clip: number
  lon0: number
  sin0: number
  cos0: number
  edge: number
}

let lastFace: Face | null = null

/**
 * The trigonometry of the view centre, worked out once per orientation.
 *
 * Every point series asks `onVisibleFace` once per mark on every frame of a
 * globe turning, with the same rotation each time, so this remembers the last
 * answer instead of building a rotation per point: that made each frame cost
 * twice what projecting alone does. Keyed by value, not by projection, because
 * the answer depends on the angles alone, and a scratch rotation inside
 * `Viewport.underRotation` is then just a different key.
 */
function faceFor(lambda: number, phi: number, clip: number): Face {
  const face = lastFace
  if (face && face.lambda === lambda && face.phi === phi && face.clip === clip) return face
  // The centre of the view is the place the rotation brings to 0°, 0°.
  lastFace = {
    lambda,
    phi,
    clip,
    lon0: -lambda,
    sin0: Math.sin(-phi * RAD),
    cos0: Math.cos(-phi * RAD),
    edge: Math.cos(clip * RAD),
  }
  return lastFace
}

/**
 * World position of a point mark, or null when the projection hides it: either
 * clipped away behind the horizon or impossible to project at all.
 *
 * This is what point series place their marks with, so a hidden place is not
 * drawn, cannot be hovered, and falls out of cluster counts and hexbin cells,
 * which already skip items with no world position.
 */
export function projectVisible(viewport: Viewport, lonLat: LonLat): WorldPoint | null {
  if (!onVisibleFace(viewport.projection, lonLat)) return null
  return viewport.project(lonLat)
}

/** Sampling step along a route whose preferred anchor is hidden: one degree. */
const ROUTE_STEP = RAD

/**
 * Where a route's tooltip and keyboard focus sit: the route's own vertex
 * `route[preferred]` (an arc's great-circle midpoint, a line's middle vertex)
 * when it is on the visible face, else the visible point along the route
 * nearest to it, else null.
 *
 * A route is drawn wherever it is on the face, so a midpoint just past a
 * globe's horizon still leaves most of the stroke on screen. Dropping the
 * anchor there sent the tooltip to the middle of the map and put the route out
 * of reach of a brush; keeping the mirrored midpoint put it on the wrong side
 * of the planet. The nearest visible point along the route is on the stroke,
 * where the reader's eye already is. Null only when none of it is visible,
 * which is when nothing of it is drawn either.
 *
 * The edges are great circles, as the path generator draws them, sampled a
 * degree apart; "nearest" is measured along the route, so a route that leaves
 * the face and comes back anchors on the stretch next to its middle.
 */
export function routeAnchor(
  viewport: Viewport,
  route: readonly LonLat[],
  preferred: number,
): WorldPoint | null {
  const middle = route[preferred]
  if (!middle) return null
  if (onVisibleFace(viewport.projection, middle)) return viewport.project(middle)
  let best: LonLat | null = null
  let bestGap = Infinity
  let along = 0
  let preferredAt = 0
  const samples: { at: number; lonLat: LonLat }[] = [{ at: 0, lonLat: route[0] }]
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]
    const b = route[i]
    const length = geoDistance(a, b)
    if (!Number.isFinite(length)) continue
    const steps = Math.max(1, Math.ceil(length / ROUTE_STEP))
    const at = geoInterpolate(a, b)
    for (let s = 1; s <= steps; s++) {
      samples.push({ at: along + (length * s) / steps, lonLat: at(s / steps) as LonLat })
    }
    along += length
    if (i === preferred) preferredAt = along
  }
  for (const { at, lonLat } of samples) {
    const gap = Math.abs(at - preferredAt)
    if (gap < bestGap && onVisibleFace(viewport.projection, lonLat)) {
      best = lonLat
      bestGap = gap
    }
  }
  return best ? viewport.project(best) : null
}

/**
 * The lon/lat a mark joined to a region sits on: the centroid of its largest
 * part.
 *
 * Measured on the sphere rather than as projected, unlike `labelAnchor`,
 * because point series keep the lon/lat and reproject it on every projection
 * change and every turn of a globe; an anchor chosen by projected area would
 * hop between parts as the map turned. The geo normaliser repairs winding, so
 * spherical area is a real area here. A region drawn as one polygon, or any
 * other geometry, is anchored at its centroid exactly as before.
 */
export function regionAnchor(geometry: Geometry | null | undefined): LonLat {
  if (geometry?.type === 'MultiPolygon' && geometry.coordinates.length > 1) {
    let best: Geometry | null = null
    let bestArea = 0
    for (const coordinates of geometry.coordinates) {
      const part: Geometry = { type: 'Polygon', coordinates }
      const area = geoArea(part)
      if (area > bestArea) {
        bestArea = area
        best = part
      }
    }
    if (best) return geoCentroid(best) as LonLat
  }
  // Wrapped as a feature so a null geometry gives NaN, the "no location" answer
  // callers already check for, rather than a throw.
  return geoCentroid({ type: 'Feature', geometry: geometry ?? null, properties: {} }) as LonLat
}
