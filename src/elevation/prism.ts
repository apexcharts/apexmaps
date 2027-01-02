/**
 * One column of a pixel map, as path tails, in the form `geo/PixelGrid`'s
 * `dotTail` returns them. Used for the map's columns and the height key.
 *
 * @module elevation/prism
 */
import type { DotTail, dotTail as DotTailFn } from '../geo/PixelGrid'
import type { PixelShape } from '../types'

/**
 * A side face of a column, named by where it faces. A square or a circle shows
 * one face towards the reader (`front`); a pointy-topped hexagon or a diamond
 * shows two slanted ones, the lit one on the left and the shaded one on the
 * right.
 */
export type PrismFace = 'front' | 'left' | 'right'

export interface PrismFaces {
  /** The dot, lifted to the top of the column. */
  top: DotTail
  /** The faces below the top that a tilted view shows, in painting order. */
  sides: { face: PrismFace; tail: DotTail }[]
}

const SQRT3_2 = Math.sqrt(3) / 2

/**
 * One column of a pixel map, as path tails relative to the centre of its base
 * on the tilted ground, in the same form `dotTail` returns.
 *
 * The view is a tilt about the screen's horizontal axis and nothing else, so
 * the lattice's rows stay level and north stays up. A face shows only if it
 * faces the reader, which under that view means facing south: east and west
 * faces are seen edge on and are never drawn. That is why a square shows a top
 * and one front face and reads as a flat bar, while a hexagon and a diamond
 * show two lower faces and read as solid.
 *
 * `height` is the drawn height in world units, straight up the screen. It is
 * not shortened by the tilt: the option that sets it is the drawn length, so
 * changing the tilt never rescales the data. At zero the column is its top
 * alone, which is the flat dot.
 *
 * @param cosT Cosine of the tilt, which shortens the cap into an ellipse or a
 *   flattened polygon lying on the ground.
 * @param dotTail The core's dot outline (handed over in the kit), which the
 *   top is.
 */
export function prismFaces(
  shape: PixelShape,
  half: number,
  height: number,
  cosT: number,
  precision: number,
  dotTail: typeof DotTailFn,
): PrismFaces {
  const e = Math.max(0, height)
  const lift = (tail: DotTail): DotTail => ({ dx: tail.dx, dy: tail.dy - e, d: tail.d })
  const top = lift(dotTail(shape, half, precision, cosT))
  if (!(e > 0)) return { top, sides: [] }

  const h = round(half, precision)
  const s = round(half * 2, precision)
  const v = round(e, precision)
  const hy = half * cosT
  switch (shape) {
    case 'square':
      return {
        top,
        sides: [{ face: 'front', tail: { dx: -half, dy: hy - e, d: `h${s}v${v}h${-s}z` } }],
      }
    case 'diamond': {
      const y = round(hy, precision)
      return {
        top,
        sides: [
          // Left corner down to the bottom corner, then down the column and back.
          { face: 'left', tail: { dx: -half, dy: -e, d: `l${h},${y}v${v}l${-h},${-y}z` } },
          // Bottom corner up to the right corner.
          { face: 'right', tail: { dx: 0, dy: hy - e, d: `l${h},${-y}v${v}l${-h},${y}z` } },
        ],
      }
    }
    case 'hexagon': {
      const r = half / SQRT3_2
      const rh = (r / 2) * cosT
      const y = round(rh, precision)
      return {
        top,
        sides: [
          // Lower-left vertex to the bottom vertex.
          { face: 'left', tail: { dx: -half, dy: rh - e, d: `l${h},${y}v${v}l${-h},${-y}z` } },
          // Bottom vertex to the lower-right vertex.
          { face: 'right', tail: { dx: 0, dy: r * cosT - e, d: `l${h},${-y}v${v}l${-h},${y}z` } },
        ],
      }
    }
    case 'circle':
    default: {
      // The band between the lower half of the base ellipse and the lower half
      // of the top's: down the left edge, along the base, up the right edge and
      // back along the top.
      const y = round(hy, precision)
      return {
        top,
        sides: [
          {
            face: 'front',
            tail: {
              dx: -half,
              dy: -e,
              d: `v${v}a${h},${y} 0 0,0 ${s},0v${-v}a${h},${y} 0 0,1 ${-s},0z`,
            },
          },
        ],
      }
    }
  }
}

/** `geo/PixelGrid`'s rounding, copied: a module loads no core code. */
function round(value: number, precision: number): number {
  const f = 10 ** precision
  // Adding zero, so -0 never reaches a path string as "-0".
  return Math.round(value * f) / f + 0
}
