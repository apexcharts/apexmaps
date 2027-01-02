/**
 * What the pixel columns and the spike series share: how tall a mark may
 * stand, how its sides are shaded, and which options stand it up at all.
 *
 * @module elevation/shared
 */
import type { Viewport } from '../geo/Viewport'
import type { ElevationKit } from '../modules/hosts'
import type { NormalizedGeo, PixelHeightOptions, PixelSeriesOptions, PixelShape } from '../types'

/** The tilt `geo.view.tilt: 'auto'` resolves to when a pixel series has height. */
export const DEFAULT_TILT = 35

/** The automatic tallest column: this many lattice rows, as seen on screen. */
const CAP_ROWS = 8
/** ...but never shorter than this, in screen pixels... */
const CAP_MIN = 24
/** ...and never more than this share of the plot's shorter side. */
export const CAP_SHARE = 0.15
/** Past this share of the plot's shorter side, tall columns hide much of the map. */
export const CAP_WARN_SHARE = 0.25
/**
 * The tallest any column may stand, as a share of the plot's height, however
 * tall `height.range` asks for. The fit keeps this much room above the ground,
 * and past it the ground is squeezed towards nothing and the map vanishes.
 */
const CAP_LIMIT_SHARE = 0.5

/**
 * The most room a globe leaves round its disc for marks standing radially off
 * it, as a share of the plot's shorter side. The room is taken from every side
 * of the plot, so past about half of this share the disc is squeezed towards a
 * point with every spike fanning out of it. At this share a 460px plot keeps a
 * globe of about a third of its half height, and the marks standing off it
 * are held to the same length.
 */
const RADIAL_ROOM_SHARE = 0.3

/**
 * The tallest mark standing radially off a globe when unset: this share of the
 * globe's radius. Measured on the prototype: past it a spike at the limb reads
 * as a line leaving the globe rather than a mark standing on it. Shared with
 * the spike series, and by the map's fit, which leaves this much room round
 * the disc.
 */
export const RADIAL_CAP_SHARE = 0.35

/** `height.shading` when unset. */
export const DEFAULT_SHADING = 0.3

/**
 * OkLab lightness below which a class is dark enough that darkening its sides
 * shows nothing, so they are lightened instead.
 */
const DARK_CLASS = 0.35

const SHAPES: readonly PixelShape[] = ['circle', 'square', 'diamond', 'hexagon']

export function isShape(value: unknown): value is PixelShape {
  return SHAPES.includes(value as PixelShape)
}

/**
 * The longest any mark standing radially off a globe may be, in screen pixels
 * at the opening zoom, and so the most room the fit leaves round the disc.
 */
export function radialRoomLimit(viewport: Viewport): number {
  return RADIAL_ROOM_SHARE * Math.min(viewport.width, viewport.height)
}

/**
 * The automatic tallest mark standing radially off a globe: `RADIAL_CAP_SHARE`
 * of its radius, held to `radialRoomLimit` for a globe fitted to a region,
 * whose radius can be many times the plot.
 */
export function radialAutoCap(viewport: Viewport): number {
  const auto = Math.max(0, RADIAL_CAP_SHARE * (viewport.projection?.scale() ?? 0))
  if (!(viewport.width > 0 && viewport.height > 0)) return auto
  return Math.min(auto, radialRoomLimit(viewport))
}

/**
 * The tallest mark `height.range` asks for, in screen pixels: held to half the
 * plot's height for a column, and to `radialRoomLimit` for a spike standing
 * radially off a globe. Null when the range names no tallest.
 */
export function rangeCap(
  viewport: Viewport,
  range: [number, number] | undefined,
  radial = false,
): number | null {
  if (!range || !Number.isFinite(range[1])) return null
  // A plot with no size yet has no room to measure; hold nothing until it does.
  if (!(viewport.width > 0 && viewport.height > 0)) return Math.max(0, range[1])
  const limit = radial ? radialRoomLimit(viewport) : CAP_LIMIT_SHARE * viewport.height
  return Math.max(0, Math.min(range[1], limit))
}

/**
 * The warning for a `height.range` longer than the plot leaves room for, or
 * null when it fits. Shared by the pixel and spike series so both say the same.
 */
export function rangeCapWarning(
  viewport: Viewport,
  range: [number, number] | undefined,
  radial: boolean,
  mark: 'column' | 'spike',
): string | null {
  const tallest = range?.[1]
  const limit = rangeCap(viewport, range, radial)
  if (tallest == null || limit == null || !(tallest > limit)) return null
  const room = radial
    ? `more than ${RADIAL_ROOM_SHARE * 100}% of the plot's shorter side, which is all the room a globe can leave round its disc before it shrinks to nothing`
    : "more than half the plot's height, which would leave the ground no room to be drawn in"
  return `height.range ${tallest} is ${room}; the tallest ${mark} is drawn at ${Math.round(limit)}px`
}

/** `height` as an object, or null when the series has none. */
export function heightOptionsOf(config: { height?: unknown }): PixelHeightOptions | null {
  const h = config.height
  if (h === true) return {}
  return h && typeof h === 'object' ? (h as PixelHeightOptions) : null
}

/**
 * Whether a pixel series' options stand its dots up as columns on a flat map:
 * height, on a geo grid, and the series shown. What `geo.view.tilt: 'auto'`
 * and the headroom in the fit are decided by, from the options alone.
 */
export function wantsColumns(config: {
  type?: string
  height?: unknown
  grid?: string
  visible?: boolean
}): boolean {
  return (
    config.type === 'pixel' &&
    config.visible !== false &&
    config.grid !== 'screen' &&
    !!heightOptionsOf(config)
  )
}

/**
 * The automatic tallest column, in screen pixels at the opening zoom: eight
 * lattice rows as seen on screen, at least 24px and at most 15% of the plot's
 * shorter side.
 *
 * Eight rows because occlusion depends on the tallest column measured in rows
 * and on nothing else (not the tilt), and at eight rows fewer than one base in
 * twenty is hidden on real data. The floor keeps a fine lattice from growing
 * stubs; the ceiling keeps a coarse one from towering over the map.
 *
 * @param nominal World units between neighbouring dots on the ground.
 * @param ratio The lattice's row gap as a share of its column step.
 */
export function autoHeightCap(viewport: Viewport, nominal: number, ratio: number): number {
  const ceiling = CAP_SHARE * Math.min(viewport.width, viewport.height)
  const rows = CAP_ROWS * nominal * ratio * viewport.tiltCos
  return Math.max(0, Math.min(Math.max(rows, CAP_MIN), ceiling))
}

/**
 * The tallest column a pixel series' options ask for, in screen pixels at the
 * opening zoom: `height.range[1]` when given (held to half the plot's height),
 * the automatic height otherwise.
 * Null when the series draws no columns. Asked by the map while it fits, before
 * the series exists, because the fit has to leave room above the ground for it.
 */
export function pixelHeightCap(
  viewport: Viewport,
  config: PixelSeriesOptions,
  geo: NormalizedGeo,
  kit: ElevationKit,
): number | null {
  if (!wantsColumns(config)) return null
  const ranged = rangeCap(viewport, heightOptionsOf(config)?.range)
  if (ranged != null) return ranged
  const asked = config.spacing
  const spacing =
    asked != null && Number.isFinite(asked) && asked > 0 ? asked : kit.defaultGeoSpacing(geo)
  const shape = isShape(config.shape) ? config.shape : 'circle'
  const lattice =
    config.lattice === 'square' || config.lattice === 'staggered'
      ? config.lattice
      : kit.latticeFor(shape)
  return autoHeightCap(
    viewport,
    kit.nominalSpacing(viewport, spacing, geo),
    kit.rowRatio(shape, lattice),
  )
}

/**
 * The colours of a column's faces. The top is the class colour itself; the lit
 * side is mixed three quarters of `shading` towards black and the shaded side
 * six fifths of it, and a thin rim round the top is mixed a third of the way to
 * white, which parts a top from the face of the column behind it.
 *
 * A dark class swallows a darker side, so there the sides are mixed towards
 * white instead, with the lit side taking the larger share so the light still
 * falls from the left.
 */
export function columnShades(
  base: string,
  shading: number,
  kit: Pick<ElevationKit, 'mix' | 'parseColor' | 'rgbToOklab'>,
): { lit: string; shaded: string; rim: string } {
  const rgb = kit.parseColor(base)
  if (!rgb) return { lit: base, shaded: base, rim: base }
  const s = clamp01(shading)
  const dark = kit.rgbToOklab(rgb)[0] < DARK_CLASS
  const { mix } = kit
  return dark
    ? {
        lit: mix(base, '#ffffff', 1.2 * s),
        shaded: mix(base, '#ffffff', 0.75 * s),
        rim: mix(base, '#ffffff', 0.35),
      }
    : {
        lit: mix(base, '#000000', 0.75 * s),
        shaded: mix(base, '#000000', 1.2 * s),
        rim: mix(base, '#ffffff', 0.35),
      }
}

export function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : DEFAULT_SHADING
}
