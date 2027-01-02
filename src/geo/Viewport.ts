/**
 * The three-space transform chain: data -> world -> screen.
 *
 * ```
 *  lon/lat  --projection-->  world px (fitted once)  --camera-->  screen px
 * ```
 *
 * The projection is fitted to the container **once**, so world coordinates are
 * projected pixels at camera scale 1. Panning and zooming are then a pure affine
 * transform applied to a single SVG group, which is why interaction never
 * triggers reprojection. Reprojection
 * happens only when the projection itself, the container size, or the fitted
 * extent changes.
 *
 * Nothing in this module stores screen coordinates: labels, annotations and
 * story scenes anchor in data or world space so a resize cannot invalidate them
 * (section 5.1, rule 1).
 *
 * A flat map can also be tipped back (`setTilt`), which is how height reads as
 * height: the ground is foreshortened vertically about a fixed pivot, after the
 * projection and before the camera. Living here, at the one place every
 * projected coordinate comes from, is what keeps outlines, hit targets, labels,
 * bubbles, annotations and tooltip anchors on the tilted ground without any of
 * them knowing about it. It is not a camera matrix, because the camera has to
 * stay a uniform scale and a translate: hit testing, symbol placement and
 * `screenToWorld` all rely on that.
 *
 * @module geo/Viewport
 */

import { geoPath, geoBounds, geoCentroid } from 'd3-geo'
import { createProjection, isAzimuthal, isComposite, isGlobe, isMercator } from './Projections'
import type { GeoProjection } from './Projections'
import type { Rotation } from './Versor'
import type {
  CameraState,
  LonLat,
  Padding,
  ProjectionName,
  ProjectionSpec,
  ScreenPoint,
  WorldBounds,
  WorldPoint,
} from '../types'

/** A d3 path generator, which doubles as a measurement tool. */
export interface GeoPathLike {
  (object: unknown): string | null
  bounds: (object: unknown) => [[number, number], [number, number]]
  centroid: (object: unknown) => [number, number]
  area: (object: unknown) => number
}

/** The steepest a flat map may be tipped back, in degrees. */
export const MAX_TILT = 60

const RAD = Math.PI / 180

/** What a d3 projection stream hands downstream. */
interface GeoSink {
  point(x: number, y: number, z?: number): void
  lineStart(): void
  lineEnd(): void
  polygonStart(): void
  polygonEnd(): void
  sphere?(): void
}

export class Viewport {
  width: number
  height: number
  projection: GeoProjection | null = null
  projectionName = ''
  /**
   * Draws and measures in world space as the map is shown, tilt included. Every
   * outline, graticule, sphere, annotation area and label anchor goes through it.
   */
  path: GeoPathLike | null = null
  /**
   * The same generator on the untilted ground, for the few callers that work
   * in the plane the projection itself draws on: sampling a pixel lattice, and
   * the fit, which sizes the ground before it is tipped back.
   */
  groundPath: GeoPathLike | null = null
  /** Degrees the map is tipped back. 0, looking straight down, unless `setTilt` said otherwise. */
  tilt = 0
  /** `cos(tilt)`: how much a vertical distance on the ground is shortened on screen. */
  tiltCos = 1
  /**
   * The world y the tilt shortens distances towards: the middle of the plot as
   * it was last fitted. Fixed at the fit rather than read live, so a resize that
   * has not refitted yet cannot move the ground under what was drawn on it.
   */
  private _pivot = 0
  camera: CameraState = { k: 1, x: 0, y: 0 }
  /** World-space bounds of the fitted content. */
  worldBounds: WorldBounds | null = null
  /**
   * The box the last fit framed, as `frameBounds` would measure it for the same
   * object: the bounds, or across the seam the side it chose. Kept because a
   * Dorling layout is framed by exactly this box, and measuring it again is one
   * more pass over every boundary, about 9 ms for the US states at 10m.
   */
  fittedFrame: WorldBounds | null = null
  /** The projection as specified, to tell a resize's rebuild from a new projection. */
  private _projectionKey = ''
  /**
   * The side of the seam each object was framed on (see `_seamSide`), with the
   * projection and turn it was chosen under. Choosing weighs both halves by
   * area, four passes over the geometry, and the answer is about geography and
   * orientation, never pixels, so a resize or a refit asks once and then
   * measures only the half it already chose.
   */
  private _seamSides = new WeakMap<object, { view: string; side: number }>()
  /**
   * The projection's `[lambda, phi, gamma]`, mirrored here so callers have one
   * place to read it and so it survives the projection being rebuilt by a
   * resize. Unlike the camera this is *not* a view transform: changing it moves
   * the sphere under the projection, so every projected coordinate on the map is
   * stale afterwards and has to be recomputed.
   */
  rotation: Rotation = [0, 0, 0]

  constructor({ width = 0, height = 0 }: { width?: number; height?: number } = {}) {
    this.width = width
    this.height = height
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
  }

  setProjection(spec: ProjectionName | ProjectionSpec): void {
    this.projection = createProjection(spec)
    this.projectionName = typeof spec === 'string' ? spec : spec?.name || 'equalEarth'
    this._projectionKey = typeof spec === 'string' ? spec : JSON.stringify(spec ?? null)
    // Read back rather than copy the spec: composite projections ignore `rotate`
    // and several projections carry a non-zero default, so the projection itself
    // is the only honest source.
    const angles = typeof this.projection.rotate === 'function' ? this.projection.rotate() : null
    this.rotation = angles ? [angles[0] ?? 0, angles[1] ?? 0, angles[2] ?? 0] : [0, 0, 0]
    // `geoPath` with no context returns SVG path strings. It lives on the
    // viewport rather than inside the renderer because the series measure and
    // project through it too.
    this._makePath()
  }

  /**
   * Tip the flat map back by `degrees`, clamped to `0..MAX_TILT`.
   *
   * Takes effect on the next `fit`, which is where the pivot is chosen and the
   * ground is sized to leave room for what stands on it. The caller decides
   * whether a projection may be tilted at all: a globe is refused upstream,
   * because its marks stand off the sphere instead.
   */
  setTilt(degrees: number): void {
    const t = Number.isFinite(degrees) ? Math.max(0, Math.min(MAX_TILT, degrees)) : 0
    this.tilt = t
    this.tiltCos = t > 0 ? Math.cos(t * RAD) : 1
    this._makePath()
  }

  /**
   * Build both path generators for the projection as it stands.
   *
   * Every place that used to assign `geoPath(projection)` calls this instead, so
   * none of them can forget the tilt: an outline built without it drifts off the
   * dots and labels drawn on the tilted ground. Untilted, `path` is the ground
   * generator itself and nothing is wrapped, so a flat map pays nothing.
   *
   * Tilted, the projection's stream feeds a sink that shortens each y towards
   * the pivot before handing it on. The wrapper is remembered per downstream
   * sink: d3 hands the same sink back on every call (one for strings, one for
   * bounds, one for centroids), and the projection's own stream cache only hits
   * when it is given the very object it built last time.
   */
  private _makePath(): void {
    const p = this.projection
    if (!p) {
      this.path = null
      this.groundPath = null
      return
    }
    const ground = geoPath(p as never) as unknown as GeoPathLike
    this.groundPath = ground
    if (this.tiltCos === 1) {
      this.path = ground
      return
    }
    const pivot = this._pivot
    const c = this.tiltCos
    const wrapped = new WeakMap<GeoSink, GeoSink>()
    const tilted = {
      stream(sink: GeoSink) {
        let inner = wrapped.get(sink)
        if (!inner) {
          // Methods are called through `sink` every time rather than captured,
          // because d3's area and centroid sinks swap their own methods as a
          // ring starts and ends.
          inner = {
            point: (x, y) => sink.point(x, pivot + (y - pivot) * c),
            lineStart: () => sink.lineStart(),
            lineEnd: () => sink.lineEnd(),
            polygonStart: () => sink.polygonStart(),
            polygonEnd: () => sink.polygonEnd(),
            sphere: () => sink.sphere?.(),
          }
          wrapped.set(sink, inner)
        }
        return (p as unknown as { stream: (s: GeoSink) => unknown }).stream(inner)
      },
    }
    this.path = geoPath(tilted as never) as unknown as GeoPathLike
  }

  /** A point on the ground, as the tilted map shows it. */
  toTilted([x, y]: WorldPoint): WorldPoint {
    return this.tiltCos === 1 ? [x, y] : [x, this._pivot + (y - this._pivot) * this.tiltCos]
  }

  /** A point on the tilted map, back on the ground it was drawn from. */
  toGround([x, y]: WorldPoint): WorldPoint {
    return this.tiltCos === 1 ? [x, y] : [x, this._pivot + (y - this._pivot) / this.tiltCos]
  }

  private _tiltBounds(b: WorldBounds | null): WorldBounds | null {
    if (!b || this.tiltCos === 1) return b
    return [this.toTilted(b[0]), this.toTilted(b[1])]
  }

  /**
   * Whether the projection can be spun at all: it has to rotate, and it has to
   * invert, because grabbing a point on the sphere is how a drag decides what to
   * rotate by.
   */
  get rotatable(): boolean {
    return (
      !!this.projection &&
      typeof this.projection.rotate === 'function' &&
      typeof this.projection.invert === 'function' &&
      !isComposite(this.projectionName)
    )
  }

  /** Whether this projection is a globe, so a drag should spin it by default. */
  get isGlobeView(): boolean {
    return this.rotatable && isGlobe(this.projectionName)
  }

  /**
   * Turn the sphere. Longitude is wrapped rather than clamped, so a globe spins
   * through 360 degrees and keeps going instead of stopping at the antimeridian.
   *
   * The projection's scale and translate are untouched, so world coordinates stay
   * in the same space and the camera survives: rotating never refits, which is
   * what keeps a spin from breathing in and out as different continents come into
   * view.
   */
  setRotation(angles: Rotation): void {
    if (!this.projection || typeof this.projection.rotate !== 'function') return
    if (isComposite(this.projectionName)) return
    const next: Rotation = [wrapDegrees(angles[0]), angles[1] ?? 0, angles[2] ?? 0]
    if (!next.every(Number.isFinite)) return
    this.rotation = next
    this.projection.rotate(next)
    // `geoPath` reads `projection.stream` on every call and d3-geo invalidates
    // its stream cache inside `rotate`, so the existing generator already emits
    // the new geometry. Nothing to rebuild.
  }

  /**
   * Fit the projection so `object` fills the container, minus padding.
   *
   * On a tilted map the ground is fitted first, as if seen from straight above,
   * into a box tall enough that it fills the plot once it is tipped back, less
   * `headroom` at the top for whatever stands on it. The tilted ground and its
   * headroom are then centred together in the plot. The headroom is worked out
   * from the options by the caller, never from the data, so a data update that
   * changes the heights never moves the map.
   *
   * @param object Any GeoJSON object: FeatureCollection, Feature or geometry.
   * @param headroom Screen pixels kept clear above the tilted ground.
   */
  fit(object: unknown, padding: Padding = 0, headroom = 0): void {
    if (!this.projection || !object) return
    const p =
      typeof padding === 'number'
        ? { top: padding, right: padding, bottom: padding, left: padding }
        : { top: 0, right: 0, bottom: 0, left: 0, ...padding }

    const x0 = p.left
    const y0 = p.top
    const x1 = Math.max(x0 + 1, this.width - p.right)
    const y1 = Math.max(y0 + 1, this.height - p.bottom)

    const c = this.tiltCos
    this._pivot = this.height / 2
    const room = Math.max(1, y1 - y0 - (c < 1 ? Math.max(0, headroom) : 0))
    const middle = (y0 + y1) / 2
    // Untilted while the ground is fitted: every measurement inside the fit is
    // in the plane the projection draws on, which is the only plane the fit's
    // rescaling arithmetic is true in.
    this.tiltCos = 1
    let fallback: boolean
    try {
      fallback = this._fitGround(object, x0, middle - room / c / 2, x1, middle + room / c / 2)
    } finally {
      this.tiltCos = c
    }
    this._makePath()
    if (fallback) {
      this.fit({ type: 'Sphere' }, padding, headroom)
      return
    }
    if (c < 1) this._placeTilted(object, y0, y1, headroom)

    this.worldBounds = this.measure(object)
    // Tipped back like the bounds beside it, as `frameBounds` does: the side is
    // measured on the ground.
    this.fittedFrame =
      (typeof this.projection.fitExtent === 'function' &&
        this._crossesSeam(object) &&
        this._tiltBounds(this._seamSide(object))) ||
      this.worldBounds
  }

  /**
   * Move the tilted ground so it and its headroom sit together in the middle of
   * the plot. Shifting the projection's translate by `dy / cos` moves every
   * tilted coordinate by `dy`, since the tilt is linear in y.
   */
  private _placeTilted(object: unknown, y0: number, y1: number, headroom: number): void {
    const p = this.projection
    if (!p || typeof p.translate !== 'function') return
    const box = this.frameBounds(object)
    if (!box) return
    const ground = box[1][1] - box[0][1]
    const slack = Math.max(0, y1 - y0 - ground - Math.max(0, headroom))
    const dy = y0 + slack / 2 + Math.max(0, headroom) - box[0][1]
    if (!Number.isFinite(dy) || Math.abs(dy) < 1e-6) return
    const [tx, ty] = p.translate()
    p.translate([tx, ty + dy / this.tiltCos])
    this._makePath()
  }

  /**
   * The fit proper, on the untilted ground.
   *
   * @returns Whether nothing of `object` survived and the sphere should be
   *   fitted instead.
   */
  private _fitGround(object: unknown, x0: number, y0: number, x1: number, y1: number): boolean {
    if (!this.projection) return false
    if (typeof this.projection.fitExtent === 'function') {
      // Decided once, before the scale changes, because it is a question about
      // geography and the projection's orientation, not about pixels.
      const cut = this._crossesSeam(object)
      const frame = () => (cut && this._seamSide(object)) || this.measure(object)
      // Across the seam the box worth fitting is one side of it, which
      // `fitExtent` cannot be told about, so its pass over the whole object
      // would only be thrown away. `_fitBox` is a linear rescale from whatever
      // scale the projection has, so it needs no pass before it, and a second
      // one, measured at the new scale, is the refinement `_refineFit` does in
      // two passes. So a fit across the seam walks the geometry no more often
      // than a fit did before the seam was considered. Only when the box cannot
      // be fitted does `fitExtent` run after all, so the map is never unfitted.
      if (cut && this._fitBox(frame(), x0, y0, x1, y1)) {
        this._fitBox(frame(), x0, y0, x1, y1)
      } else {
        this.projection.fitExtent(
          [
            [x0, y0],
            [x1, y1],
          ],
          object,
        )
        this._makePath()
        this._refineFit(frame, x0, y0, x1, y1)
      }
      // Nothing of `object` survived the clip, so d3 measured an empty box and
      // fitted to it, which is a NaN scale: every path after that is NaN, and
      // no rotation can bring the map back because the scale stays poisoned.
      // An azimuthal projection turned away from its data, or an explicit
      // rotate and clip angle that hide everything, end up here. The sphere is
      // the honest fallback, an empty globe that a rotation can still fill.
      // Only on projections that can rotate: those are the ones whose clip can
      // hide a whole object, and the ones that can draw a sphere at all.
      if (!this._fitted() && this.rotatable && !isSphere(object)) return true
    } else if (typeof this.projection.scale === 'function') {
      // Projections without fitExtent (rare, and only custom ones) get a
      // best-effort centre so they render something sane rather than nothing.
      this.projection.translate([(x0 + x1) / 2, (y0 + y1) / 2])
      this._makePath()
    }
    return false
  }

  /**
   * Correct `fitExtent`'s residual overflow.
   *
   * d3-geo's `fitExtent` measures bounds at a fixed reference scale, but geodesic
   * edges are adaptively resampled, so at the final (larger) scale the rendered
   * shape is very slightly bigger than what was measured: an edge between two
   * points at the same latitude bows poleward along its great circle. The result
   * is a fit that overflows its extent by a pixel or two and clips at the
   * container boundary.
   *
   * Dense real-world coastlines hide this, sparse geometry (bounding boxes,
   * schematic shapes, tilegrams) does not. One correction pass converges because
   * the residual after rescaling is second-order.
   *
   * @param frame Measures the box being fitted: the object's bounds, or the
   *   side of the seam the fit chose (see `frameBounds`).
   */
  private _refineFit(
    frame: () => WorldBounds | null,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): void {
    if (!this.projection) return
    const bounds = frame()
    if (!bounds) return

    const targetW = x1 - x0
    const targetH = y1 - y0
    const actualW = bounds[1][0] - bounds[0][0]
    const actualH = bounds[1][1] - bounds[0][1]
    if (actualW <= 0 || actualH <= 0) return

    const correction = Math.min(targetW / actualW, targetH / actualH)
    // Only act on real overflow. Shrinking on every fit would compound rounding
    // error, and a sub-pixel gap is invisible.
    if (correction >= 1 || (1 - correction) * Math.max(actualW, actualH) < 0.5) return

    const scale = this.projection.scale() * correction
    this.projection.scale(scale)
    this._makePath()

    // Re-centre: scaling happened about the projection origin, not the content.
    const scaled = frame()
    if (!scaled) return
    const translate = this.projection.translate()
    this.projection.translate([
      translate[0] + (x0 + x1) / 2 - (scaled[0][0] + scaled[1][0]) / 2,
      translate[1] + (y0 + y1) / 2 - (scaled[0][1] + scaled[1][1]) / 2,
    ])
    this._makePath()
  }

  /**
   * Rescale and re-centre the projection so a world-space box fills the extent.
   *
   * `fitExtent` can only fit an object, and on a flat map the object it was
   * given may be cut at the seam into pieces at opposite edges, so the box worth
   * fitting is one the caller measured. Projected coordinates are the translate
   * plus the scale times a fixed offset, so the box's centre keeps its offset
   * through the rescale and the new translate puts it in the middle.
   *
   * @returns Whether it fitted: false, and the projection untouched, when there
   *   is no box or the projection has no usable scale to rescale from.
   */
  private _fitBox(
    box: WorldBounds | null,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): boolean {
    const p = this.projection
    if (!p || !box || !this._fitted()) return false
    const [[bx0, by0], [bx1, by1]] = box
    const factor = Math.min((x1 - x0) / (bx1 - bx0), (y1 - y0) / (by1 - by0))
    if (!(factor > 0) || !Number.isFinite(factor)) return false
    const scale = p.scale()
    if (!(scale > 0)) return false
    const [tx, ty] = p.translate()
    const ux = ((bx0 + bx1) / 2 - tx) / scale
    const uy = ((by0 + by1) / 2 - ty) / scale
    p.scale(scale * factor)
    p.translate([(x0 + x1) / 2 - ux * scale * factor, (y0 + y1) / 2 - uy * scale * factor])
    this._makePath()
    return true
  }

  /** Whether the last fit left the projection with a usable scale and translate. */
  private _fitted(): boolean {
    const p = this.projection
    if (!p || typeof p.scale !== 'function') return true
    const [tx, ty] = p.translate()
    return Number.isFinite(p.scale()) && Number.isFinite(tx) && Number.isFinite(ty)
  }

  /**
   * The world-space box worth framing for `object`: its bounds, except on a
   * flat map where the object crosses the seam, where it is the side of the
   * seam that holds most of it.
   *
   * A flat projection cuts geometry at its antimeridian, so Russia, Fiji or the
   * Aleutians come out as pieces at opposite edges of the map and their planar
   * bounds span its whole width. Framing that box zooms to the world and
   * centres on the wrong ocean. The map cannot show both sides at once without
   * turning, so the honest frame is the side a reader would recognise the
   * place by: mainland Russia, Fiji's main islands, the United States without
   * the tail of the Aleutians. Globes never need this, they turn instead.
   */
  frameBounds(object: unknown): WorldBounds | null {
    // The side is measured on the ground, where the seam's clip works, and
    // tipped back like everything else drawn.
    return (
      (this._crossesSeam(object) && this._tiltBounds(this._seamSide(object))) ||
      this.measure(object)
    )
  }

  /**
   * Whether this projection cuts `object` at its seam into pieces on both
   * sides of the map.
   *
   * Only asked of flat projections whose seam is a meridian, the antimeridian
   * turned by the projection's longitude: the ones where each piece lands
   * wholly to one side of the central meridian's vertical line. A tilted sphere
   * or a turned plane cuts along some other curve, and a globe clips to a
   * circle, so those keep the plain bounds.
   */
  private _crossesSeam(object: unknown): boolean {
    const p = this.projection
    if (!p || !object || isSphere(object) || !this.rotatable) return false
    if (isAzimuthal(this.projectionName) || this.projectionName === 'transverseMercator') {
      return false
    }
    if (typeof p.clipExtent !== 'function') return false
    if (typeof p.angle === 'function' && p.angle() !== 0) return false
    const [lambda, phi, gamma] = this.rotation
    if (phi !== 0 || gamma !== 0) return false
    const [[west], [east]] = lonLatBounds(object)
    if (!Number.isFinite(west) || !Number.isFinite(east)) return false
    // geoBounds reports the smallest longitude range, with west > east when it
    // runs through 180. All the way round means there is no side to choose.
    const span = east >= west ? east - west : east - west + 360
    if (span >= 359.999) return false
    let start = wrapDegrees(west + lambda)
    if (start >= 180) start -= 360
    if (!(start + span > 180 + 1e-9)) return false
    // `_seamSide` splits the plane at the central meridian, which is only the
    // same as splitting at the seam when the object stays clear of the central
    // meridian: then each half holds exactly one of the seam's pieces. An object
    // that reaches across both (the world without Antarctica, Europe with all
    // of Russia) would be cut in two hemispheres and lose one of them, so it
    // keeps the plain bounds, the whole width, which is what it really spans.
    return start > 0 && start + span < 360
  }

  /**
   * The world-space bounds of whichever side of the central meridian holds
   * more of `object`, or null when only one side holds any.
   *
   * Measured by letting d3 clip the projected geometry to each half of the
   * plane, so the pieces are exactly the ones the map draws. On the Mercator
   * family the halves stay inside the world square, which is the clip d3 uses
   * there by default and which keeps a polar ring from measuring as infinite.
   * On the untilted ground, because the clip extent is in the projection's own
   * plane.
   */
  private _seamSide(object: unknown): WorldBounds | null {
    const p = this.projection
    const clipExtent = p?.clipExtent
    if (!p || typeof clipExtent !== 'function') return null
    const origin = this.groundProject([-this.rotation[0], 0])
    if (!origin) return null
    const previous = clipExtent.call(p) as [[number, number], [number, number]] | null
    const half = Math.PI * p.scale()
    const far = 1e9
    const [[ex0, ey0], [ex1, ey1]] =
      previous ??
      (isMercator(this.projectionName)
        ? [
            [origin[0] - half, origin[1] - half],
            [origin[0] + half, origin[1] + half],
          ]
        : [
            [-far, -far],
            [far, far],
          ])
    const halves = [
      [
        [ex0, ey0],
        [Math.min(origin[0], ex1), ey1],
      ],
      [
        [Math.max(origin[0], ex0), ey0],
        [ex1, ey1],
      ],
    ] as [[number, number], [number, number]][]
    const boundsIn = (extent: [[number, number], [number, number]]) => {
      clipExtent.call(p, extent)
      const path = geoPath(p as never) as unknown as GeoPathLike
      const b = path.bounds(object)
      return { path, bounds: b && b.flat().every(Number.isFinite) ? (b as WorldBounds) : null }
    }
    const view = `${this._projectionKey}|${this.rotation.join(',')}`
    const key = typeof object === 'object' && object !== null ? object : null
    const known = key ? this._seamSides.get(key) : undefined
    try {
      // Chosen before, under this projection and turn: only its half is measured.
      if (known?.view === view) return known.side < 0 ? null : boundsIn(halves[known.side]).bounds
      const sides: { bounds: WorldBounds; size: number; side: number }[] = []
      halves.forEach((extent, side) => {
        const { path, bounds } = boundsIn(extent)
        if (!bounds) return
        // Area decides, so a sliver of the Aleutians cannot outvote Alaska.
        // Lines and points have none, and fall back to the box they fill.
        const size =
          path.area(object) || (bounds[1][0] - bounds[0][0]) * (bounds[1][1] - bounds[0][1])
        sides.push({ bounds, size, side })
      })
      const best = sides.length < 2 ? null : sides[0].size > sides[1].size ? sides[0] : sides[1]
      if (key) this._seamSides.set(key, { view, side: best ? best.side : -1 })
      return best ? best.bounds : null
    } finally {
      clipExtent.call(p, previous)
    }
  }

  /**
   * World-space bounding box of a GeoJSON object under the current projection.
   *
   */
  measure(object: unknown): WorldBounds | null {
    if (!this.path || !object) return null
    const b = this.path.bounds(object)
    if (!b || !Number.isFinite(b[0][0]) || !Number.isFinite(b[1][0])) return null
    return b as WorldBounds
  }

  /**
   * SVG path string for a feature, in world space (camera-independent, so it is
   * safe to cache for the lifetime of the projection).
   *
   */
  pathFor(feature: { geometry?: unknown } | null | undefined): string | null {
    if (!this.path || !feature?.geometry) return null
    return this.path(feature.geometry) || null
  }

  /**
   * The SVG transform implementing the camera. Applied to one group, so panning
   * and zooming cost one attribute write regardless of feature count.
   *
   */
  transform(): string {
    const { k, x, y } = this.camera
    return `translate(${x},${y}) scale(${k})`
  }

  worldToScreen([wx, wy]: WorldPoint): ScreenPoint {
    const { k, x, y } = this.camera
    return [wx * k + x, wy * k + y]
  }

  screenToWorld([sx, sy]: ScreenPoint): WorldPoint {
    const { k, x, y } = this.camera
    return [(sx - x) / k, (sy - y) / k]
  }

  /** Null when the point is clipped away by the projection. Tilted, as drawn. */
  project(lonLat: LonLat): WorldPoint | null {
    const w = this.groundProject(lonLat)
    return w && this.tiltCos !== 1 ? this.toTilted(w) : w
  }

  /** `project` on the untilted ground, in the plane the projection draws on. */
  groundProject(lonLat: LonLat): WorldPoint | null {
    if (!this.projection) return null
    const w = this.projection(lonLat)
    if (!w || !Number.isFinite(w[0]) || !Number.isFinite(w[1])) return null
    return w as WorldPoint
  }

  /**
   * The place under a world point as drawn (tilted), or null when the
   * projection has no inverse or the point is off the map.
   */
  invert(world: WorldPoint): LonLat | null {
    if (!this.projection || typeof this.projection.invert !== 'function') return null
    const ll = this.projection.invert(this.toGround(world))
    if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null
    return ll as LonLat
  }

  lonLatToScreen(lonLat: LonLat): ScreenPoint | null {
    const w = this.project(lonLat)
    return w ? this.worldToScreen(w) : null
  }

  /** Null when the projection has no inverse. */
  screenToLonLat(screen: ScreenPoint): LonLat | null {
    return this.invert(this.screenToWorld(screen))
  }

  /**
   * Spherical bounds of a GeoJSON object, in degrees. Used for `frame()` and for
   * diagnostics; unlike `measure()` this is projection-independent.
   *
   */
  static bounds(object: unknown): [LonLat, LonLat] {
    return geoBounds(object as never) as [LonLat, LonLat]
  }

  static centroid(object: unknown): LonLat {
    return geoCentroid(object as never) as LonLat
  }

  /**
   * Camera state that frames a world-space box inside the container.
   *
   * @param bounds World-space box.
   */
  cameraForBounds(
    bounds: WorldBounds,
    {
      padding = 24,
      maxZoom = Number.POSITIVE_INFINITY,
    }: { padding?: Padding; maxZoom?: number } = {},
  ): CameraState {
    const p =
      typeof padding === 'number'
        ? { top: padding, right: padding, bottom: padding, left: padding }
        : { top: 0, right: 0, bottom: 0, left: 0, ...padding }

    const [[bx0, by0], [bx1, by1]] = bounds
    const bw = Math.max(bx1 - bx0, 1e-6)
    const bh = Math.max(by1 - by0, 1e-6)

    // Padding-aware framing matters more than it sounds: in a scrollytelling
    // layout half the viewport is text, so "fit this feature into the visible
    // area" is the real requirement.
    const availW = Math.max(1, this.width - p.left - p.right)
    const availH = Math.max(1, this.height - p.top - p.bottom)

    const k = Math.min(maxZoom, Math.min(availW / bw, availH / bh))
    const cx = (bx0 + bx1) / 2
    const cy = (by0 + by1) / 2
    const x = p.left + availW / 2 - cx * k
    const y = p.top + availH / 2 - cy * k
    return { k, x, y }
  }

  /**
   * Camera state centred on a geographic point at a given scale.
   *
   */
  cameraForCenter(lonLat: LonLat, k: number): CameraState | null {
    const w = this.project(lonLat)
    if (!w) return null
    return { k, x: this.width / 2 - w[0] * k, y: this.height / 2 - w[1] * k }
  }

  /**
   * The geographic point currently at the centre of the viewport.
   *
   */
  center(): LonLat | null {
    return this.screenToLonLat([this.width / 2, this.height / 2])
  }

  /**
   * Whether web-map tiles land on this projection as axis-aligned rectangles.
   *
   * Only the Mercator family, and only unturned: a slippy-map tile is a square
   * of spherical Mercator with Greenwich in the middle, so a rotated, tilted or
   * mirrored Mercator cuts every tile into a shape the tile is not.
   */
  get tileAligned(): boolean {
    const p = this.projection
    if (!p || !isMercator(this.projectionName)) return false
    // A tilt foreshortens every tile into a shape the tile is not, as a turn does.
    if (this.tiltCos !== 1) return false
    if (this.rotation.some((angle) => angle !== 0)) return false
    if (typeof p.angle === 'function' && p.angle() !== 0) return false
    if (typeof p.reflectX === 'function' && p.reflectX()) return false
    if (typeof p.reflectY === 'function' && p.reflectY()) return false
    return true
  }

  /**
   * The camera as a web-map zoom level: 0 shows the whole world 256px wide,
   * and each level doubles it. Fractional between levels. Null when tiles do
   * not line up with the projection, because the number would then name a
   * level whose tiles cannot be drawn on this map.
   */
  webZoom(): number | null {
    if (!this.tileAligned || typeof this.projection?.scale !== 'function') return null
    // d3's Mercator scale is pixels per radian, so the world is 2π of them wide.
    return Math.log2((2 * Math.PI * this.projection.scale() * this.camera.k) / 256)
  }

  /**
   * The web-Mercator world square on screen, `x`, `y` of its top-left corner
   * and its `size` in screen pixels. Null unless tiles line up with the
   * projection (see `tileAligned`).
   *
   * This is the square a web map's tiles divide, and the one d3 clips an
   * unturned Mercator to. Anything on screen outside it is off the map, which
   * inverting the projection cannot say: d3 wraps a longitude past the world's
   * edge back round to the far side, so a point left of the map reads as being
   * on its right. Reading positions off the square instead is linear and exact.
   */
  worldSquare(): { x: number; y: number; size: number } | null {
    if (!this.tileAligned || typeof this.projection?.scale !== 'function') return null
    const origin = this.lonLatToScreen([0, 0])
    if (!origin) return null
    // d3's Mercator scale is pixels per radian, so the world is 2π of them wide.
    const size = 2 * Math.PI * this.projection.scale() * this.camera.k
    if (!(size > 0) || !Number.isFinite(size)) return null
    return { x: origin[0] - size / 2, y: origin[1] - size / 2, size }
  }

  /**
   * The longitude and latitude range on screen, as `[[west, south], [east, north]]`.
   *
   * Sampled on a grid rather than read off the corners, because on a globe or
   * a conic the extremes are rarely at the corners, and a corner can be off the
   * sphere altogether. A sample counts only if it projects back to where it was
   * taken: a point off the map still inverts to *somewhere* (past the world's
   * edge d3 wraps it to the far side, off a globe it lands on the limb), and
   * one such sample used to stretch the range across the whole world.
   *
   * Exact on an unturned Mercator, close elsewhere. A view that runs across the
   * antimeridian reports the full longitude range, -180 to 180, rather than a
   * box with west greater than east: that keeps `west <= lon <= east` a test a
   * host can trust to include everything on screen. Null when the projection
   * cannot be inverted or nothing on screen is on the map.
   */
  visibleBounds(): [LonLat, LonLat] | null {
    if (!this.projection || typeof this.projection.invert !== 'function') return null
    // On an unturned Mercator the world is a square on screen, and the wrappers
    // listen on every frame, so the common case is a little arithmetic.
    const square = this.worldSquare()
    if (square) return this._visibleSquare(square)
    const steps = 8
    const sample = (point: ScreenPoint): LonLat | null => {
      const ll = this.screenToLonLat(point)
      const back = ll ? this.lonLatToScreen(ll) : null
      if (!ll || !back) return null
      return Math.abs(back[0] - point[0]) <= 1 && Math.abs(back[1] - point[1]) <= 1 ? ll : null
    }
    const at = (i: number, j: number): ScreenPoint => [
      (this.width * i) / steps,
      (this.height * j) / steps,
    ]
    const grid: (LonLat | null)[][] = []
    for (let i = 0; i <= steps; i++) {
      grid.push([])
      for (let j = 0; j <= steps; j++) grid[i].push(sample(at(i, j)))
    }
    const kept = grid.flat().filter((ll): ll is LonLat => ll !== null)
    // Where the map's edge crosses the grid, the last sample on the map can be
    // an eighth of the screen short of it, so the edge is found by bisecting
    // between that sample and its neighbour off the map.
    const edge = (inside: ScreenPoint, outside: ScreenPoint) => {
      let a = inside
      let b = outside
      let found: LonLat | null = null
      for (let n = 0; n < 12; n++) {
        const mid: ScreenPoint = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        const ll = sample(mid)
        if (ll) {
          found = ll
          a = mid
        } else {
          b = mid
        }
      }
      if (found) kept.push(found)
    }
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        for (const [di, dj] of [
          [1, 0],
          [0, 1],
        ]) {
          const ni = i + di
          const nj = j + dj
          if (ni > steps || nj > steps) continue
          const here = grid[i][j]
          const there = grid[ni][nj]
          if (here && !there) edge(at(i, j), at(ni, nj))
          else if (!here && there) edge(at(ni, nj), at(i, j))
        }
      }
    }
    if (!kept.length) return null
    const lons = kept.map((ll) => ll[0])
    let south = Infinity
    let north = -Infinity
    for (const [, value] of kept) {
      const lat = Math.max(-90, Math.min(90, value))
      if (lat < south) south = lat
      if (lat > north) north = lat
    }
    // Unwrapped about the middle of the view, so samples either side of the
    // antimeridian land next to each other rather than at opposite ends.
    const centre = this.center()
    const ref = centre && Number.isFinite(centre[0]) ? centre[0] : lons[0]
    let west = Infinity
    let east = -Infinity
    for (const lon of lons) {
      const unwrapped = ref + wrapDegrees(lon - ref)
      if (unwrapped < west) west = unwrapped
      if (unwrapped > east) east = unwrapped
    }
    if (west < -180 || east > 180) {
      west = -180
      east = 180
    }
    return [
      [west, south],
      [east, north],
    ]
  }

  /** `visibleBounds` on an unturned Mercator, read off the world square. */
  private _visibleSquare(square: { x: number; y: number; size: number }): [LonLat, LonLat] | null {
    const left = Math.max(0, square.x)
    const right = Math.min(this.width, square.x + square.size)
    const top = Math.max(0, square.y)
    const bottom = Math.min(this.height, square.y + square.size)
    if (!(right > left) || !(bottom > top)) return null
    const lon = (sx: number) => ((sx - square.x) / square.size) * 360 - 180
    const lat = (sy: number) =>
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (sy - square.y)) / square.size))) * 180) / Math.PI
    return [
      [lon(left), lat(bottom)],
      [lon(right), lat(top)],
    ]
  }

  /**
   * Whether re-centring this projection means **turning the sphere** rather
   * than panning the plane.
   *
   * True for the azimuthal family, false for everything laid out flat and for
   * composite projections such as Albers USA, which translate their insets
   * internally and break under any rotation. The camera consults this to decide
   * whether a `center` target is a pan or a rotation: on a globe it has to be a
   * rotation, because no amount of screen-space panning can bring the far
   * hemisphere into view.
   */
  supportsRecentre(): boolean {
    return this.rotatable && isAzimuthal(this.projectionName)
  }

  /**
   * Run `fn` with the sphere temporarily turned to `rotation`, then put it back.
   *
   * This is how a camera move works out where it is going: the destination
   * camera has to be measured against the sphere as it will be *after* the
   * move, or the move pans across the screen to chase a point the rotation was
   * about to bring home anyway. Nothing renders inside the callback, so the
   * projection's momentary state is never observable; `finally` guarantees that
   * stays true even if `fn` throws.
   */
  underRotation<T>(rotation: Rotation, fn: () => T): T {
    if (!this.projection || typeof this.projection.rotate !== 'function') return fn()
    const current = this.rotation
    try {
      this.projection.rotate(rotation)
      return fn()
    } finally {
      this.projection.rotate(current)
    }
  }

  /**
   * The rotation that brings a place to the sub-observer point: the centre of an
   * azimuthal projection, and on a globe the point facing the viewer.
   *
   * Any roll the reader has applied by dragging is preserved, because a camera
   * move was asked to go somewhere, not to level the horizon.
   */
  rotationFor([lon, lat]: LonLat): Rotation {
    return [-lon, -lat, this.rotation[2]]
  }

  /** The place currently at the sub-observer point. */
  subObserver(): LonLat {
    return [-this.rotation[0], -this.rotation[1]]
  }
}

/**
 * `geoBounds` per object, remembered. A lon/lat box is geography alone, with
 * no projection, size or turn in it, and the seam test asks for it on every fit,
 * so a render, an update and each frame of a drag-resize used to walk every
 * vertex of the map once more for the same answer. Keyed weakly by the object:
 * the collections fitted here are built by the geo normaliser and never edited
 * afterwards, and one that is dropped takes its entry with it.
 */
const LON_LAT_BOUNDS = new WeakMap<object, [LonLat, LonLat]>()

function lonLatBounds(object: unknown): [LonLat, LonLat] {
  if (typeof object !== 'object' || object === null) {
    return geoBounds(object as never) as [LonLat, LonLat]
  }
  let bounds = LON_LAT_BOUNDS.get(object)
  if (!bounds) {
    bounds = geoBounds(object as never) as [LonLat, LonLat]
    LON_LAT_BOUNDS.set(object, bounds)
  }
  return bounds
}

function isSphere(object: unknown): boolean {
  return (object as { type?: unknown } | null)?.type === 'Sphere'
}

/** Fold a longitude into (-180, 180], so a spin never accumulates unbounded. */
function wrapDegrees(value: number): number {
  if (!Number.isFinite(value)) return 0
  const wrapped = ((value + 180) % 360 + 360) % 360 - 180
  return wrapped === -180 ? 180 : wrapped
}
