/**
 * The legend's key to heights: reference columns drawn as the map draws its
 * own, or reference spikes for a spike series. Built here and handed to the
 * core legend as a finished figure (`LegendSection.figure`).
 *
 * @module elevation/HeightKey
 */
import type { ElevationKit } from '../modules/hosts'
import type { PixelShape } from '../types'
import { prismFaces } from './prism'

/**
 * The tallest reference column the height key draws, in pixels. The key is
 * always this tall, whatever its columns are, so a zoom that redraws it never
 * changes the legend's height and with it the plot's.
 */
export const HEIGHT_KEY_TALLEST = 64

/** One reference column in the height key: a value and how tall it stands on screen. */
export interface HeightLegendEntry {
  value: number
  label: string
  height: number
}

/** How the reference columns are drawn: as the map draws its own, or as spikes at a base width. */
export interface HeightKeyLook {
  shape: PixelShape | 'spike'
  tilt: number
  shading?: number
  width?: number
}

type KeyKit = Pick<ElevationKit, 'html' | 'svg' | 'dotPath' | 'dotTail' | 'fillTemplate'>

/**
 * Reference columns side by side on one ground line, shortest first, each
 * labelled with its value under its foot. Drawn in the map's own shape and
 * tilt so a reader matches like with like, and in the text colour rather
 * than a class colour: height is a measure of its own, and a coloured key
 * would read as one more class. The sides are the same ink more opaque than
 * the top, which is darker on a light page and lighter on a dark one, the
 * way the map shades a dark class.
 *
 * Not interactive, like the bubble size key: a height is not a class, so
 * there is nothing for a click to switch off.
 *
 * @param label The accessible name, with `{heights}` to fill in
 *   (`locale.heightLegend`, or `locale.spikeLegend` for spikes).
 */
export function heightKeyFigure(
  heights: HeightLegendEntry[],
  look: HeightKeyLook,
  label: string,
  kit: KeyKit,
): HTMLElement {
  if (look.shape === 'spike') return spikeKey(heights, look, label, kit)
  const { svg, dotPath, dotTail } = kit
  const shape = look.shape
  const half = 6
  const slot = 44
  const pad = 2
  const cosT = Math.cos((Math.max(0, Math.min(60, look.tilt)) * Math.PI) / 180)
  const shading = Math.max(0, Math.min(1, look.shading ?? 0.3))
  // Room above the ground for the tallest column the key ever draws plus
  // its cap, and below it for the rest of the foot and the label.
  const capReach = (shape === 'hexagon' ? half / (Math.sqrt(3) / 2) : half) * cosT
  const ground = pad + HEIGHT_KEY_TALLEST + capReach
  const height = Math.ceil(ground + capReach + 14)
  const width = slot * heights.length

  const children: SVGElement[] = []
  heights.forEach((entry, i) => {
    const x = slot * i + slot / 2
    const faces = prismFaces(shape, half, Math.max(0, entry.height), cosT, 2, dotTail)
    faces.sides.forEach((side, s) => {
      children.push(
        svg('path', {
          d: dotPath(x, ground, side.tail, 2),
          fill: 'currentColor',
          'fill-opacity': (
            0.3 +
            (s === faces.sides.length - 1 && s > 0 ? 1.2 : 0.75) * shading
          ).toFixed(3),
        }),
      )
    })
    children.push(
      svg('path', {
        d: dotPath(x, ground, faces.top, 2),
        fill: 'currentColor',
        'fill-opacity': 0.3,
        stroke: 'currentColor',
        'stroke-opacity': 0.35,
        'stroke-width': 0.6,
      }),
      caption(kit, x, height, entry.label),
    )
  })
  return chart(kit, 'apexmaps-legend-heights', width, height, label, heights, children)
}

/**
 * Reference spikes side by side on one ground line, shortest first, each
 * labelled under its foot: the spike key, drawn as the map draws a spike
 * (the whole triangle, its right-hand half more opaque) at the series' own
 * width, in the text colour for the reason the column key gives.
 */
function spikeKey(
  heights: HeightLegendEntry[],
  look: HeightKeyLook,
  label: string,
  kit: KeyKit,
): HTMLElement {
  const { svg } = kit
  const slot = 40
  const pad = 2
  const half = Math.max(1, Math.min(12, (look.width ?? 7) / 2))
  const shading = Math.max(0, Math.min(1, look.shading ?? 0.3))
  const ground = pad + HEIGHT_KEY_TALLEST
  const height = Math.ceil(ground + 14)
  const width = slot * heights.length
  const children: SVGElement[] = []
  heights.forEach((entry, i) => {
    const x = slot * i + slot / 2
    const tip = ground - Math.max(0, entry.height)
    children.push(
      svg('path', {
        d: `M${x - half},${ground}L${x},${tip}L${x + half},${ground}Z`,
        fill: 'currentColor',
        'fill-opacity': 0.35,
      }),
      svg('path', {
        d: `M${x},${ground}L${x},${tip}L${x + half},${ground}Z`,
        fill: 'currentColor',
        'fill-opacity': (0.2 + shading).toFixed(3),
      }),
      caption(kit, x, height, entry.label),
    )
  })
  return chart(
    kit,
    'apexmaps-legend-heights apexmaps-legend-spikes',
    width,
    height,
    label,
    heights,
    children,
  )
}

/** A reference mark's value, under its foot. */
function caption(kit: KeyKit, x: number, height: number, text: string): SVGElement {
  return kit.svg('text', {
    x,
    y: height - 2,
    'text-anchor': 'middle',
    'font-size': 10,
    fill: 'currentColor',
    text,
  })
}

/** The key's SVG, named for a screen reader, in the legend's wrapper. */
function chart(
  kit: KeyKit,
  className: string,
  width: number,
  height: number,
  label: string,
  heights: HeightLegendEntry[],
  children: SVGElement[],
): HTMLElement {
  const figure = kit.svg(
    'svg',
    {
      class: className,
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': kit.fillTemplate(label, {
        heights: heights.map((h) => h.label).join(', '),
      }),
    },
    children,
  )
  return kit.html('div', { class: 'apexmaps-legend-height-wrap' }, [figure])
}
