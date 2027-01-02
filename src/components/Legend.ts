/**
 * Legend.
 *
 * A choropleth is won or lost here: the legend is the only place a reader learns
 * what the colours mean and where the class boundaries fell. So it renders the
 * actual computed breaks (never a decorative gradient), shows the no-data swatch
 * whenever any feature lacks data, and is interactive by default because muting a
 * class is the cheapest useful exploration available.
 *
 * Bubble series get a **nested-circle** legend instead: three reference circles
 * drawn concentrically at round values. It is the only bubble legend that lets a
 * reader decode areas rather than guess them, and almost nobody ships it.
 *
 * @module components/Legend
 */

import { html, svg, remove, empty } from '../utils/dom'
import { patternSwatch } from '../renderers/Paint'
import { dotPath, dotTail, prismFaces } from '../geo/PixelGrid'
import { formatNumber } from '../scales/Scale'
import { DEFAULT_LOCALE, fillTemplate } from '../core/Locale'
import type { LegendItem, LegendOptions, PixelShape, SizeLegendEntry } from '../types'

/** Matches `.apexmaps-legend-swatch` in the stylesheet, less its 1px border. */
const SWATCH_SIZE = 12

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

/**
 * How far from either end of a continuous bar, as a share of its length, the
 * zero tick has to be to be drawn. Text cannot be measured here without a
 * reflow, and closer than this a "0" would sit on the end label beside it.
 */
const ZERO_TICK_CLEARANCE = 0.12

export interface LegendSection {
  title?: string
  /**
   * Keep `title` even when `legend.title` is set. For a section that belongs
   * to no series, such as a Dorling layout's circles: `legend.title` names the
   * colour, and printing it over the key to the sizes says the circles measure
   * the colour.
   */
  ownTitle?: boolean
  /** Classed or gradient colour legend. */
  items?: LegendItem[]
  continuous?: boolean
  gradient?: { offset: number; color: string }[]
  /**
   * Where zero sits along a continuous bar, 0 to 1, when the scale anchors its
   * ramp there. Ticked under the bar, because that is where the colour turns
   * from one hue to the other and the two end labels do not say where.
   */
  zero?: number | null
  /** Nested-circle size legend, for proportional symbols. */
  sizes?: SizeLegendEntry[]
  /** Reference columns for a pixel map's heights, shortest first. */
  heights?: HeightLegendEntry[]
  /**
   * How the reference columns are drawn: as the map draws its own. `'spike'`
   * draws the key of a spike series, at its base `width` in pixels.
   */
  heightShape?: { shape: PixelShape | 'spike'; tilt: number; shading?: number; width?: number }
  /** Index of the series this section describes, for muting callbacks. */
  seriesIndex?: number
}

/** The live gradient bar for one series, so hover can move its marker. */
interface BarHandle {
  marker: HTMLElement
  label: HTMLElement
  /** A left/right legend runs its bar bottom-to-top, so the marker moves in y. */
  vertical: boolean
}

export class Legend {
  readonly container: HTMLElement
  /** Re-pointed at the live config on every draw; see `_syncComponentOptions`. */
  options: LegendOptions
  /** `locale.sizeLegend`: the size key's accessible name, `{sizes}` filled in. */
  sizeLabel = DEFAULT_LOCALE.sizeLegend
  /** `locale.heightLegend`: the height key's accessible name, `{heights}` filled in. */
  heightLabel = DEFAULT_LOCALE.heightLegend
  /** `locale.spikeLegend`: the spike key's accessible name, `{heights}` filled in. */
  spikeLabel = DEFAULT_LOCALE.spikeLegend
  readonly onToggle: (classIndex: number, muted: boolean, seriesIndex: number) => void
  el: HTMLElement | null = null
  /** Muted class indices, keyed by series index. */
  readonly muted = new Map<number, Set<number>>()
  /** Gradient bars by series index, rebuilt on every render. */
  private bars = new Map<number, BarHandle>()

  constructor({
    container,
    options,
    onToggle,
  }: {
    container: HTMLElement
    options: LegendOptions
    onToggle?: (classIndex: number, muted: boolean, seriesIndex: number) => void
  }) {
    this.container = container
    this.options = options || {}
    this.onToggle = onToggle ?? (() => {})
  }

  /** Render one section per series that has something to explain. */
  render(sections: LegendSection[]): void {
    // Hidden after a first render (`updateOptions`, or a responsive rule for a
    // narrow screen) has a legend on screen already, and returning early left it
    // there: clickable, and with the root's layout class gone, laid out outside
    // the map. The muted classes are kept, as they are when a legend empties, so
    // showing it again brings back what the reader had switched off.
    if (this.options.show === false) {
      remove(this.el)
      this.el = null
      this.bars.clear()
      return
    }

    const meaningful = sections.filter(
      (s) =>
        (s.items && s.items.length) ||
        (s.sizes && s.sizes.length) ||
        s.heights?.length ||
        s.gradient?.length,
    )
    this.bars.clear()

    if (!meaningful.length) {
      remove(this.el)
      this.el = null
      return
    }

    if (!this.el) {
      this.el = html('div')
      this.container.appendChild(this.el)
    }
    // Re-applied on every render, not only at creation: `position` and `align`
    // are the two legend options a caller is most likely to change through
    // `updateOptions` or a responsive rule, and setting the class once meant
    // both changed the config and moved nothing.
    this.el.setAttribute(
      'class',
      `apexmaps-legend apexmaps-legend--${this.options.position || 'bottom'}` +
        ` apexmaps-legend--align-${this.options.align || 'center'}` +
        (this.isVertical() ? ' apexmaps-legend--vertical' : ''),
    )
    empty(this.el)

    for (const section of meaningful) {
      this.el.appendChild(this.renderSection(section))
    }
  }

  private renderSection(section: LegendSection): HTMLElement {
    const wrap = html('div', { class: 'apexmaps-legend-section' })

    // `legend.title` names the colour classes. The height key beside them is a
    // different measure and keeps the name the height was given, as a section
    // that asks to keep its own title (a Dorling layout's circles) does.
    const title =
      section.ownTitle || section.heights?.length
        ? section.title
        : (this.options.title ?? section.title)
    if (title) {
      wrap.appendChild(html('div', { class: 'apexmaps-legend-title', text: title }))
    }

    if (section.sizes?.length) {
      wrap.appendChild(this.sizeLegend(section.sizes))
      return wrap
    }

    if (section.heights?.length) {
      wrap.appendChild(this.heightLegend(section.heights, section.heightShape))
      return wrap
    }

    // The no-data swatch is always the last item, so dropping it leaves the
    // class indices the muting callback reports unchanged.
    const items =
      this.options.showNull === false
        ? (section.items ?? []).filter((i) => !i.isNull)
        : (section.items ?? [])

    const style =
      this.options.style === 'auto' || !this.options.style
        ? section.continuous
          ? 'gradient'
          : 'classes'
        : this.options.style

    if (style === 'gradient' && section.gradient?.length) {
      // The stylesheet gives this section its width, because the bar inside it
      // has none of its own; see `.apexmaps-legend-section--gradient`.
      wrap.classList.add('apexmaps-legend-section--gradient')
      wrap.appendChild(
        this.gradientBar(items, section.gradient, section.seriesIndex ?? 0, section.zero),
      )
    } else {
      wrap.appendChild(this.classList(items, section.seriesIndex ?? 0))
    }
    return wrap
  }

  /**
   * The colour chip for a class, which is a patch of the map rather than a
   * decoration: a textured series puts its actual tile here, so what the reader
   * matches against the map is what the map drew.
   */
  private swatch(item: LegendItem): HTMLElement {
    if (item.mark) return dotSwatch(item.mark, item.color)
    const el = html('span', {
      class: `apexmaps-legend-swatch${item.pattern ? ' is-patterned' : ''}`,
      style: item.pattern ? undefined : { background: item.color },
      'aria-hidden': 'true',
    })
    if (item.pattern) el.appendChild(patternSwatch(item.pattern, SWATCH_SIZE))
    return el
  }

  private classList(items: LegendItem[], seriesIndex: number): HTMLElement {
    const list = html('div', { class: 'apexmaps-legend-items', role: 'list' })
    const mutedSet = this.mutedFor(seriesIndex)

    items.forEach((item, i) => {
      const interactive = this.options.interactive !== false && !item.isNull
      const isMuted = mutedSet.has(i)
      const label = this.options.formatter ? this.options.formatter(item, i) : item.label

      const entry = html(
        interactive ? 'button' : 'div',
        {
          class: `apexmaps-legend-item${isMuted ? ' is-muted' : ''}${item.isNull ? ' is-null' : ''}`,
          role: interactive ? undefined : 'listitem',
          type: interactive ? 'button' : undefined,
          'aria-pressed': interactive ? String(!isMuted) : undefined,
          title:
            item.count != null
              ? `${item.label} (${item.count} ${item.count === 1 ? 'feature' : 'features'})`
              : item.label,
        },
        [this.swatch(item), html('span', { class: 'apexmaps-legend-label', text: label })],
      )

      if (interactive) {
        entry.addEventListener('click', () => {
          const nowMuted = !mutedSet.has(i)
          if (nowMuted) mutedSet.add(i)
          else mutedSet.delete(i)
          entry.classList.toggle('is-muted', nowMuted)
          entry.setAttribute('aria-pressed', String(!nowMuted))
          this.onToggle(i, nowMuted, seriesIndex)
        })
      }

      list.appendChild(entry)
    })

    return list
  }

  private gradientBar(
    items: LegendItem[],
    gradient: { offset: number; color: string }[],
    seriesIndex: number,
    zero?: number | null,
  ): HTMLElement {
    const vertical = this.isVertical()
    const stops = gradient.map((s) => `${s.color} ${(s.offset * 100).toFixed(1)}%`).join(', ')
    const nullItem = items.find((i) => i.isNull)
    const real = items.filter((i) => !i.isNull)

    const marker = html('div', { class: 'apexmaps-legend-marker', 'aria-hidden': 'true' }, [
      html('span', { class: 'apexmaps-legend-marker-arrow' }),
    ])
    const markerLabel = html('div', {
      class: 'apexmaps-legend-marker-label',
      'aria-hidden': 'true',
    })
    marker.appendChild(markerLabel)
    this.bars.set(seriesIndex, { marker, label: markerLabel, vertical })

    const wrap = html('div', { class: 'apexmaps-legend-gradient-wrap' }, [
      html('div', { class: 'apexmaps-legend-gradient-track' }, [
        html('div', {
          class: 'apexmaps-legend-gradient',
          style: { background: `linear-gradient(to ${vertical ? 'top' : 'right'}, ${stops})` },
          'aria-hidden': 'true',
        }),
        marker,
      ]),
      this.gradientLabels(real, vertical, zero),
    ])

    if (nullItem) {
      wrap.appendChild(
        html('div', { class: 'apexmaps-legend-item is-null' }, [
          html('span', {
            class: 'apexmaps-legend-swatch',
            style: { background: nullItem.color },
            'aria-hidden': 'true',
          }),
          html('span', {
            class: 'apexmaps-legend-label',
            text: nullItem.label,
          }),
        ]),
      )
    }

    return wrap
  }

  /**
   * Numbers under the bar.
   *
   * A continuous bar has two ends and nothing in between, so the ends are the
   * labels. A classed bar has boundaries, and the boundary is the number the
   * reader needs: printing "10 to 20" under a band says the same thing twice and
   * leaves the band edge unlabelled, which is where the eye actually goes.
   *
   * The one number a continuous bar adds is zero, when the scale anchors its
   * ramp there (`zero`): the point where decline turns to growth. It is left off
   * when it would sit on top of an end label.
   */
  private gradientLabels(real: LegendItem[], vertical: boolean, zero?: number | null): HTMLElement {
    const format = this.options.tickFormatter ?? formatNumber
    const classed = real.length > 2 && real.every((i) => i.from != null && i.to != null)

    if (!classed) {
      // The ends are formatted by `tickFormatter` too, as its type promises, so
      // they read the same as a zero tick between them.
      const end = (item: LegendItem | undefined, value: number | undefined) =>
        this.options.tickFormatter && value != null
          ? this.options.tickFormatter(value)
          : (item?.label ?? '')
      const first = real[0]
      const last = real[real.length - 1]
      const ends = [
        html('span', { text: end(first, first?.from) }),
        html('span', { text: end(last, last?.to) }),
      ]
      if (zero == null || zero < ZERO_TICK_CLEARANCE || zero > 1 - ZERO_TICK_CLEARANCE) {
        return html('div', { class: 'apexmaps-legend-gradient-labels' }, ends)
      }
      const at = `${(zero * 100).toFixed(2)}%`
      const tick = html('span', {
        class: 'apexmaps-legend-tick apexmaps-legend-zero',
        style: vertical ? { bottom: at } : { left: at },
        text: format(0),
      })
      return html('div', { class: 'apexmaps-legend-gradient-labels has-zero' }, [...ends, tick])
    }

    const ticks = real.slice(1).map((item, i) => {
      const at = `${(((i + 1) / real.length) * 100).toFixed(2)}%`
      return html('span', {
        class: 'apexmaps-legend-tick',
        style: vertical ? { bottom: at } : { left: at },
        text: format(item.from as number),
      })
    })
    return html('div', { class: 'apexmaps-legend-gradient-labels is-ticks' }, ticks)
  }

  /**
   * Move the hover marker to `position` (0 to 1 along the bar). Called as the
   * pointer crosses features: the reader sees where the feature they are looking
   * at falls on the scale without translating a colour back into a number.
   */
  highlight(seriesIndex: number, position: number | null, label?: string): void {
    if (this.markerEnabled() === false) return
    const bar = this.bars.get(seriesIndex)
    if (!bar) return
    if (position == null) {
      this.clearHighlight()
      return
    }
    const pct = Math.max(0, Math.min(1, position)) * 100
    if (bar.vertical) bar.marker.style.bottom = `${pct.toFixed(2)}%`
    else bar.marker.style.left = `${pct.toFixed(2)}%`
    bar.marker.classList.add('is-visible')
    bar.label.textContent = this.markerLabels() && label ? label : ''
  }

  /** Park every marker. */
  clearHighlight(): void {
    for (const bar of this.bars.values()) {
      bar.marker.classList.remove('is-visible')
      bar.label.textContent = ''
    }
  }

  /** Left and right legends are columns, so their bar runs vertically. */
  private isVertical(): boolean {
    const position = this.options.position
    return position === 'left' || position === 'right'
  }

  private markerEnabled(): boolean {
    const marker = this.options.marker
    if (marker === false) return false
    if (typeof marker === 'object' && marker.show === false) return false
    return true
  }

  private markerLabels(): boolean {
    const marker = this.options.marker
    return typeof marker === 'object' ? marker.label !== false : true
  }

  /**
   * Nested circles, sharing a bottom edge so their diameters line up and the areas
   * can be compared directly.
   */
  private sizeLegend(sizes: SizeLegendEntry[]): HTMLElement {
    const largest = sizes[0]
    if (!largest) return html('div')

    const pad = 2
    const width = largest.radius * 2 + pad * 2 + 56
    const baseline = largest.radius * 2 + pad + 13
    const centreX = largest.radius + pad

    // Each label sits level with the top of its circle, unless that is closer
    // than a line of text to the label above, when it steps down a line and its
    // leader slants to reach it. Small circles (a Dorling of counties, where the
    // largest is a few pixels across) otherwise printed all three labels on top
    // of one another.
    const LINE = 11
    const labelY: number[] = []
    for (const entry of sizes) {
      const top = baseline - entry.radius * 2
      const previous = labelY[labelY.length - 1]
      labelY.push(previous === undefined ? top : Math.max(top, previous + LINE))
    }
    const height = Math.max(baseline + pad + 1, labelY[labelY.length - 1] + LINE / 2 + pad)

    const children: SVGElement[] = []
    sizes.forEach((entry, i) => {
      children.push(
        svg('circle', {
          cx: centreX,
          cy: baseline - entry.radius,
          r: entry.radius,
          fill: 'none',
          stroke: 'currentColor',
          'stroke-opacity': 0.55,
        }),
      )
      // Tick plus label at the top of each circle, which is where its diameter is
      // easiest to read against the shared baseline.
      children.push(
        svg('line', {
          x1: centreX,
          x2: centreX + largest.radius + 6,
          y1: baseline - entry.radius * 2,
          y2: labelY[i],
          stroke: 'currentColor',
          'stroke-opacity': 0.25,
          'stroke-dasharray': '2 2',
        }),
      )
      children.push(
        svg('text', {
          x: centreX + largest.radius + 9,
          y: labelY[i],
          'dominant-baseline': 'middle',
          'font-size': 10,
          fill: 'currentColor',
          text: entry.label,
        }),
      )
    })

    const chart = svg(
      'svg',
      {
        class: 'apexmaps-legend-sizes',
        width,
        height,
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': fillTemplate(this.sizeLabel, {
          sizes: sizes.map((s) => s.label).join(', '),
        }),
      },
      children,
    )

    return html('div', { class: 'apexmaps-legend-size-wrap' }, [chart])
  }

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
   */
  private heightLegend(
    heights: HeightLegendEntry[],
    look: LegendSection['heightShape'] = { shape: 'hexagon', tilt: 35 },
  ): HTMLElement {
    const shape = look.shape
    if (shape === 'spike') return this.spikeLegend(heights, look)
    const half = 6
    const slot = 44
    const pad = 2
    const cosT = Math.cos((Math.max(0, Math.min(60, look.tilt)) * Math.PI) / 180)
    const shading = Math.max(0, Math.min(1, look.shading ?? 0.3))
    // Room above the ground for the tallest column the key ever draws plus
    // its cap, and below it for the rest of the foot and the label.
    const capReach = (look.shape === 'hexagon' ? half / (Math.sqrt(3) / 2) : half) * cosT
    const ground = pad + HEIGHT_KEY_TALLEST + capReach
    const height = Math.ceil(ground + capReach + 14)
    const width = slot * heights.length

    const children: SVGElement[] = []
    heights.forEach((entry, i) => {
      const x = slot * i + slot / 2
      const faces = prismFaces(shape, half, Math.max(0, entry.height), cosT, 2)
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
      )
      children.push(
        svg('text', {
          x,
          y: height - 2,
          'text-anchor': 'middle',
          'font-size': 10,
          fill: 'currentColor',
          text: entry.label,
        }),
      )
    })

    const chart = svg(
      'svg',
      {
        class: 'apexmaps-legend-heights',
        width,
        height,
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': fillTemplate(this.heightLabel, {
          heights: heights.map((h) => h.label).join(', '),
        }),
      },
      children,
    )

    return html('div', { class: 'apexmaps-legend-height-wrap' }, [chart])
  }

  /**
   * Reference spikes side by side on one ground line, shortest first, each
   * labelled under its foot: the spike key, drawn as the map draws a spike
   * (the whole triangle, its right-hand half more opaque) at the series' own
   * width, in the text colour for the reason the column key gives.
   */
  private spikeLegend(
    heights: HeightLegendEntry[],
    look: NonNullable<LegendSection['heightShape']>,
  ): HTMLElement {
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
        svg('text', {
          x,
          y: height - 2,
          'text-anchor': 'middle',
          'font-size': 10,
          fill: 'currentColor',
          text: entry.label,
        }),
      )
    })
    const chart = svg(
      'svg',
      {
        class: 'apexmaps-legend-heights apexmaps-legend-spikes',
        width,
        height,
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': fillTemplate(this.spikeLabel, {
          heights: heights.map((h) => h.label).join(', '),
        }),
      },
      children,
    )
    return html('div', { class: 'apexmaps-legend-height-wrap' }, [chart])
  }

  private mutedFor(seriesIndex: number): Set<number> {
    let set = this.muted.get(seriesIndex)
    if (!set) {
      set = new Set<number>()
      this.muted.set(seriesIndex, set)
    }
    return set
  }

  /** Screen-reader text describing a colour scale, used by the a11y description. */
  static describe(items: LegendItem[]): string {
    const real = items.filter((i) => !i.isNull)
    if (!real.length) return ''
    // Class labels are ranges, so naming the lowest and highest label produced
    // "5 classes from 12 to 19 to 82 to 92": four numbers and three "to"s, which a
    // screen reader has no way to parse. Say the span, then the lowest class.
    const lowest = real[0]
    const highest = real[real.length - 1]
    const from = lowest.from ?? lowest.label
    const to = highest.to ?? highest.label
    return `${real.length} classes spanning ${from} to ${to}, the lowest being ${lowest.label}`
  }

  reset(): void {
    this.muted.clear()
  }

  destroy(): void {
    remove(this.el)
    this.el = null
    this.muted.clear()
    this.bars.clear()
  }
}

/**
 * A swatch for a pixel map: four of the map's own dots in the class colour.
 *
 * A flat chip would ask the reader to match a solid patch against a field of
 * dots on a background, which is a different colour to the eye: the dots are
 * the colour and the gaps between them are not. Four dots on the same
 * background are the thing being matched.
 */
function dotSwatch(shape: PixelShape, color: string): HTMLElement {
  const el = html('span', {
    class: 'apexmaps-legend-swatch is-dots',
    'aria-hidden': 'true',
  })
  const tail = dotTail(shape, 3, 2)
  let d = ''
  for (const [x, y] of [
    [3.5, 3.5],
    [10.5, 3.5],
    [3.5, 10.5],
    [10.5, 10.5],
  ]) {
    d += dotPath(x, y, tail, 2)
  }
  el.appendChild(
    svg('svg', { width: 14, height: 14, viewBox: '0 0 14 14' }, [svg('path', { d, fill: color })]),
  )
  return el
}
