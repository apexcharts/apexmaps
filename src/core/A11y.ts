/**
 * Accessibility.
 *
 * Ships in phase 1, not phase 3, and is free in every licence tier. Two reasons:
 * gating accessibility blocks the public-sector buyer, and a map is the chart
 * type screen-reader users are most often locked out of entirely.
 *
 * What this provides:
 *
 * - An `aria-label` plus `<desc>` auto-generated from the spec and the data, so
 *   the map announces what it shows and how the values are distributed.
 * - **Roving-tabindex keyboard navigation.** One tab stop for the whole map, then
 *   arrow keys to walk features in reading order. A tab stop per feature would
 *   make a 3,000-county map unusable by keyboard, which is the usual mistake.
 * - An optional hidden data table, which is the only reliable fallback for
 *   assistive technology that cannot interpret spatial output at all.
 *
 * @module core/A11y
 */

import { svg, html, remove } from '../utils/dom'
import type { A11yOptions, NormalizedFeature, WorldPoint } from '../types'

/**
 * One keyboard stop: a region, or one item (a bubble, a marker, a route) of a
 * point or route series. Items are addressed by series and index rather than
 * held, because a data update rebuilds the series objects they belong to.
 */
export type A11yStop =
  | { kind: 'feature'; feature: NormalizedFeature }
  | { kind: 'item'; seriesId: string; index: number }

/** What the host must expose for keyboard navigation to work. */
export interface A11yAccess {
  describe: (stop: A11yStop) => string
  focus: (stop: A11yStop) => void
  select: (stop: A11yStop) => void
}

export class A11y {
  readonly container: HTMLElement
  readonly options: A11yOptions
  readonly access: () => A11yAccess
  svgRoot: SVGSVGElement | null = null
  liveRegion: HTMLElement | null = null
  table: HTMLElement | null = null
  cursor = -1
  order: A11yStop[] = []
  private readonly _onKeyDown: (event: KeyboardEvent) => void

  constructor({
    container,
    options,
    access,
  }: {
    container: HTMLElement
    options: A11yOptions
    access: () => A11yAccess
  }) {
    this.container = container
    this.options = options || {}
    this.access = access
    this._onKeyDown = this._handleKeyDown.bind(this)
  }

  mount(
    svgRoot: SVGSVGElement,
    { label, description }: { label: string; description: string },
  ): void {
    if (this.options.enabled === false) return
    this.svgRoot = svgRoot

    svgRoot.setAttribute('role', 'application')
    svgRoot.setAttribute('aria-label', label)
    svgRoot.setAttribute('tabindex', '0')

    const desc = svg('desc', { text: description })
    svgRoot.insertBefore(desc, svgRoot.firstChild)

    // Announcements are throttled by replacing the text, not appending, so rapid
    // arrow-key travel does not flood the screen reader.
    this.liveRegion = html('div', {
      class: 'apexmaps-sr-only',
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    })
    this.container.appendChild(this.liveRegion)

    svgRoot.addEventListener('keydown', this._onKeyDown)
  }

  /**
   * Rewrite the label and description in place.
   *
   * Called whenever the map's content changes (a data update, a drilldown), so
   * assistive technology is never left describing a level the reader has left.
   */
  update({ label, description }: { label: string; description: string }): void {
    if (!this.svgRoot) return
    this.svgRoot.setAttribute('aria-label', label)
    const desc = this.svgRoot.querySelector('desc')
    if (desc) desc.textContent = description
  }

  /**
   * Regions first and items after them, each group in reading order and each
   * held to `keyboardFeatureLimit` on its own: a county map too dense to walk
   * should not take the forty bubbles drawn over it out of reach with it.
   *
   * @param anchorOf World-space anchor lookup, used only for reading order.
   */
  setNavigationOrder(
    stops: A11yStop[],
    anchorOf: (stop: A11yStop) => WorldPoint | undefined,
  ): void {
    const limit = this.options.keyboardFeatureLimit ?? 500
    // Reading order: top to bottom, then left to right, in bands. Raw y-sorting
    // zigzags across a wide map and is disorienting to walk.
    const band = 24
    const walk = (kind: A11yStop['kind']) => {
      const group = stops.filter((stop) => stop.kind === kind)
      // Above the limit, keyboard walking is not a useful interaction. The data
      // table (and the description) remain the accessible path.
      if (group.length > limit) return []
      return group.sort((a, b) => {
        const pa = anchorOf(a)
        const pb = anchorOf(b)
        const ay = Math.round((pa?.[1] ?? 0) / band)
        const by = Math.round((pb?.[1] ?? 0) / band)
        if (ay !== by) return ay - by
        return (pa?.[0] ?? 0) - (pb?.[0] ?? 0)
      })
    }
    this.order = [...walk('feature'), ...walk('item')]
  }

  private _handleKeyDown(event: KeyboardEvent): void {
    if (!this.order.length) return
    const { key } = event

    if (key === 'ArrowRight' || key === 'ArrowDown') {
      event.preventDefault()
      this._moveCursor(1)
    } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
      event.preventDefault()
      this._moveCursor(-1)
    } else if (key === 'Home') {
      event.preventDefault()
      this.cursor = 0
      this._announceCursor()
    } else if (key === 'End') {
      event.preventDefault()
      this.cursor = this.order.length - 1
      this._announceCursor()
    } else if (key === 'Enter' || key === ' ') {
      if (this.cursor >= 0) {
        event.preventDefault()
        this.access().select(this.order[this.cursor])
      }
    } else if (key === 'Escape') {
      this.cursor = -1
      this.svgRoot?.blur()
    }
  }

  private _moveCursor(delta: number): void {
    if (this.cursor === -1) this.cursor = delta > 0 ? 0 : this.order.length - 1
    else this.cursor = (this.cursor + delta + this.order.length) % this.order.length
    this._announceCursor()
  }

  private _announceCursor(): void {
    const stop = this.order[this.cursor]
    if (!stop) return
    const api = this.access()
    api.focus(stop)
    this.announce(api.describe(stop))
  }

  announce(message: string): void {
    if (this.liveRegion) this.liveRegion.textContent = message
  }

  /**
   * Hidden data table fallback.
   *
   */
  renderTable({
    caption,
    columns,
    rows,
  }: {
    caption: string
    columns: string[]
    rows: (string | number)[][]
  }): void {
    if (this.options.dataTable !== true) return
    remove(this.table)

    const thead = html('thead', {}, [
      html(
        'tr',
        {},
        columns.map((c) => html('th', { scope: 'col', text: c })),
      ),
    ])
    const tbody = html(
      'tbody',
      {},
      rows.map((r) =>
        html(
          'tr',
          {},
          r.map((cell, i) =>
            i === 0
              ? html('th', { scope: 'row', text: String(cell) })
              : html('td', { text: String(cell) }),
          ),
        ),
      ),
    )

    this.table = html('table', { class: 'apexmaps-data-table apexmaps-sr-only' }, [
      html('caption', { text: caption }),
      thead,
      tbody,
    ])
    this.container.appendChild(this.table)
  }

  /**
   * Auto-generate the map description.
   *
   * Says what kind of map it is, what it shows, the range, and the extremes,
   * because "a map of Europe" tells a screen-reader user nothing they can act on.
   *
   */
  static describe({
    type,
    featureCount,
    seriesName,
    domain,
    extremes = [],
    classDescription,
    noDataCount = 0,
    unit = ['area', 'areas'],
    height,
  }: {
    type: string
    /** How many of `unit` the map shows. */
    featureCount: number
    seriesName?: string
    domain?: [number, number]
    extremes?: { name: string; value: number }[]
    classDescription?: string
    noDataCount?: number
    /**
     * What is counted, singular then plural. Areas, unless the map's data is
     * points or routes, where the regions under them are only a basemap.
     */
    unit?: [string, string]
    /**
     * What the marks' heights show, when they stand up off the map: a second
     * encoding a screen-reader user should hear about as well as the colours.
     */
    height?: { name: string; domain: [number, number]; tallest: { name: string; value: number }[] }
  }): string {
    const parts: string[] = []
    parts.push(`${type} map of ${featureCount} ${featureCount === 1 ? unit[0] : unit[1]}`)
    if (seriesName) parts.push(`showing ${seriesName}`)
    if (domain && Number.isFinite(domain[0]) && Number.isFinite(domain[1])) {
      parts.push(`values range from ${formatValue(domain[0])} to ${formatValue(domain[1])}`)
    }
    if (classDescription) parts.push(classDescription)
    if (extremes.length) {
      parts.push(
        `highest: ${extremes.map((e) => `${e.name} at ${formatValue(e.value)}`).join(', ')}`,
      )
    }
    if (noDataCount > 0) {
      parts.push(
        `${noDataCount} ${noDataCount === 1 ? `${unit[0]} has` : `${unit[1]} have`} no data`,
      )
    }
    if (height && Number.isFinite(height.domain[0]) && Number.isFinite(height.domain[1])) {
      const tallest = height.tallest.length
        ? `; tallest: ${height.tallest.map((e) => `${e.name} at ${formatValue(e.value)}`).join(', ')}`
        : ''
      parts.push(
        `height shows ${height.name}, from ${formatValue(height.domain[0])} to ${formatValue(height.domain[1])}${tallest}`,
      )
    }
    // Each part is a sentence, so each one starts with a capital. Joining raw gave
    // "map of 37 areas. showing Adoption. values range from…", which reads as
    // machine output in exactly the place a human voice matters most.
    return `${parts.map(capitalise).join('. ')}.`
  }

  destroy(): void {
    if (this.svgRoot) this.svgRoot.removeEventListener('keydown', this._onKeyDown)
    remove(this.liveRegion)
    remove(this.table)
    this.liveRegion = null
    this.table = null
    this.svgRoot = null
    this.order = []
    this.cursor = -1
  }
}

function capitalise(sentence: string): string {
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}

function formatValue(v: number): string {
  if (!Number.isFinite(v)) return String(v)
  if (Number.isInteger(v)) return v.toLocaleString()
  return v.toFixed(2)
}
