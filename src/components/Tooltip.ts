/**
 * Tooltip.
 *
 * An HTML overlay rather than SVG text: real text wrapping, real CSS, and no
 * clipping by the SVG viewport. Positioning flips near the container edges so a
 * tooltip on a feature at the right margin does not fall off the map.
 *
 * @module components/Tooltip
 */

import { html, remove, escapeHtml } from '../utils/dom'
import { formatValue } from '../series/accessors'
import type { ScreenPoint, TooltipOptions } from '../types'

export class Tooltip {
  readonly container: HTMLElement
  /** Re-pointed at the live config on every draw; see `_syncComponentOptions`. */
  options: TooltipOptions
  el: HTMLElement | null = null
  visible = false

  constructor({ container, options }: { container: HTMLElement; options: TooltipOptions }) {
    this.container = container
    this.options = options || {}
  }

  mount(): void {
    if (this.el || this.options.enabled === false) return
    this.el = html('div', {
      class: 'apexmaps-tooltip',
      role: 'tooltip',
      'aria-hidden': 'true',
      style: { display: 'none' },
    })
    this.container.appendChild(this.el)
  }

  show({ point, html: markup }: { point: ScreenPoint; html: string }): void {
    if (!this.el) return
    this.el.innerHTML = markup
    this.el.style.display = 'block'
    this.el.setAttribute('aria-hidden', 'false')
    this.visible = true
    this.move(point)
  }

  move([x, y]: ScreenPoint): void {
    if (!this.el || !this.visible) return
    const [ox, oy] = this.options.offset || [12, 12]
    const bounds = this.container.getBoundingClientRect()
    const size = this.el.getBoundingClientRect()

    // Flip rather than clamp: a tooltip that slides along the edge covers the
    // feature the reader is pointing at.
    let left = x + ox
    let top = y + oy
    if (left + size.width > bounds.width) left = Math.max(0, x - size.width - ox)
    if (top + size.height > bounds.height) top = Math.max(0, y - size.height - oy)

    this.el.style.left = `${left}px`
    this.el.style.top = `${top}px`
  }

  hide(): void {
    if (!this.el) return
    this.el.style.display = 'none'
    this.el.setAttribute('aria-hidden', 'true')
    this.visible = false
  }

  destroy(): void {
    remove(this.el)
    this.el = null
    this.visible = false
  }

  /**
   * Default tooltip content: name, value, and the join key when it differs from
   * the name (which is exactly when a developer is debugging a join).
   *
   */
  static defaultContent({
    feature,
    value,
    datum,
    series,
    format,
    noData = 'No data',
    size,
    height,
  }: {
    feature: { key?: string; name?: string }
    value: number | null
    datum: unknown
    series?: { config?: { name?: string }; scale?: { nullLabel?: string } }
    format?: (v: number) => string
    /** `locale.noData`, for a series with no scale to carry its own label. */
    noData?: string
    /**
     * What a Dorling circle is sized by, and the size. A circle's size is half
     * of what it says, and unlike its colour it cannot be read off a legend
     * swatch to the nearest class, so the number is given. Left out when it is
     * the value the row above already shows. `field` is kept out of the extras
     * below, which would otherwise show the same number under its raw name.
     * `only` drops the value row, for the plain basemap, whose value is always
     * "No data" and would say the opposite of the size beneath it.
     */
    size?: { label: string; value: number | null; field?: string; only?: boolean }
    /**
     * A line for what the mark's height shows, when it is a measure of its own.
     * A null value says so in the same words a missing value does.
     */
    height?: { label: string; value: number | null }
  }): string {
    const title = Tooltip.defaultTitle(feature)
    const seriesName = series?.config?.name
    const formatted =
      value == null ? (series?.scale?.nullLabel ?? noData) : Tooltip.defaultValue(value, format)

    const rows: string[] = []
    rows.push(`<div class="apexmaps-tooltip-title">${escapeHtml(title)}</div>`)
    if (feature.key && feature.name && feature.key !== feature.name) {
      rows.push(`<div class="apexmaps-tooltip-key">${escapeHtml(feature.key)}</div>`)
    }
    if (!size?.only) {
      rows.push(
        `<div class="apexmaps-tooltip-row">` +
          (seriesName
            ? `<span class="apexmaps-tooltip-label">${escapeHtml(seriesName)}</span>`
            : '') +
          `<span class="apexmaps-tooltip-value">${escapeHtml(formatted)}</span>` +
          `</div>`,
      )
    }
    if (size && (size.only || size.value !== value)) {
      const shown = size.value == null ? noData : Tooltip.defaultValue(size.value, format)
      rows.push(
        `<div class="apexmaps-tooltip-row apexmaps-tooltip-size">` +
          `<span class="apexmaps-tooltip-label">${escapeHtml(size.label)}</span>` +
          `<span class="apexmaps-tooltip-value">${escapeHtml(shown)}</span>` +
          `</div>`,
      )
    }
    if (height) {
      const shown = height.value == null ? noData : Tooltip.defaultValue(height.value, format)
      rows.push(
        `<div class="apexmaps-tooltip-row apexmaps-tooltip-height">` +
          `<span class="apexmaps-tooltip-label">${escapeHtml(height.label)}</span>` +
          `<span class="apexmaps-tooltip-value">${escapeHtml(shown)}</span>` +
          `</div>`,
      )
    }

    // Surface the raw datum's other numeric fields, which saves a round trip to
    // the console when the value looks wrong. The height's own field is skipped
    // when it has a line of its own above.
    if (datum && typeof datum === 'object') {
      const extras = Object.entries(datum as Record<string, unknown>)
        .filter(
          ([k, v]) =>
            k !== 'value' && k !== size?.field && (typeof v === 'number' || typeof v === 'string'),
        )
        .filter(([k]) => k !== height?.label)
        .slice(0, 3)
      for (const [k, v] of extras) {
        rows.push(
          `<div class="apexmaps-tooltip-row apexmaps-tooltip-extra">` +
            `<span class="apexmaps-tooltip-label">${escapeHtml(k)}</span>` +
            `<span class="apexmaps-tooltip-value">${escapeHtml(String(v))}</span>` +
            `</div>`,
        )
      }
    }

    return rows.join('')
  }

  /**
   * The name the default tooltip gives a mark. Shared with the keyboard
   * announcement, so what is spoken names a place the way the screen does.
   */
  static defaultTitle(feature: { key?: string; name?: string }): string {
    return feature.name || feature.key || 'Unknown'
  }

  /**
   * A value as the default tooltip writes it: through `tooltip.valueFormatter`
   * when the page set one, as the plain number otherwise. Shared with the
   * keyboard announcement for the same reason as the title. An ordinal series'
   * value is its category, which goes through the formatter as well, under the
   * rule in `formatValue`.
   */
  static defaultValue(value: number | string, format?: (v: number) => string): string {
    return format ? formatValue(value, format) : String(value)
  }
}
