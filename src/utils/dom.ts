/**
 * Minimal DOM and SVG helpers.
 *
 * Deliberately dependency-free and namespace-correct: `createElement` on an SVG
 * tag silently produces an unrenderable HTML element, which is a bug class worth
 * designing out rather than debugging.
 *
 * @module utils/dom
 */

export const SVG_NS = 'http://www.w3.org/2000/svg'
export const XHTML_NS = 'http://www.w3.org/1999/xhtml'

/** Attribute values accepted by {@link setAttrs}. */
export type AttrValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Partial<CSSStyleDeclaration>
  | Record<string, string | number>
  | ((event: Event) => void)

export type Attrs = Record<string, AttrValue>

/**
 * Create an SVG element in the correct namespace.
 */
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: (Element | null)[] = [],
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  setAttrs(el, attrs)
  for (const child of children) if (child) el.appendChild(child)
  return el
}

export function html<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: (Node | null)[] = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  setAttrs(el, attrs)
  for (const child of children) if (child) el.appendChild(child)
  return el
}

/**
 * Set attributes, with `class`, `style`, `text`, `dataset` and `on*` handled
 * specially. `null`, `undefined` and `false` are skipped so callers can pass
 * conditional values inline.
 */
export function setAttrs(el: Element, attrs: Attrs): void {
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue

    if (key === 'class' || key === 'className') {
      el.setAttribute('class', String(value))
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign((el as HTMLElement).style, value)
    } else if (key === 'text') {
      el.textContent = String(value)
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dk, dv] of Object.entries(value as Record<string, unknown>)) {
        el.setAttribute(`data-${dk}`, String(dv))
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
    } else {
      el.setAttribute(key, value === true ? '' : String(value))
    }
  }
}

export function remove(el: Element | null | undefined): void {
  if (el && el.parentNode) el.parentNode.removeChild(el)
}

export function empty(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild)
}

/** A bare number or a pixel length: the one string form that is already pixels. */
const PIXELS = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px)?$/i

/**
 * Resolve a CSS size (`'100%'`, `400`, `'50vh'`) against a container.
 *
 * A number, a pixel string and a percentage are read here. Any other unit
 * (`'50vh'`, `'20rem'`, `'calc(100vh - 100px)'`) needs a layout to resolve, so
 * it goes to `measure`, and without one it is the fallback. It used to go
 * through `parseFloat`, which keeps the leading number and drops the unit, so
 * `'50vh'` drew a plot 50px tall and `'20rem'` one 20px tall.
 *
 * @param measure Lays any other CSS length out and returns its size in pixels
 *   (`measureLength` is the DOM one). NaN, or nothing above zero, means it
 *   could not, and the fallback is used.
 */
export function resolveSize(
  value: string | number | undefined,
  containerSize: number,
  fallback: number,
  measure?: (css: string) => number,
): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.endsWith('%')) {
      const pct = Number.parseFloat(trimmed)
      if (Number.isFinite(pct) && containerSize > 0) return (containerSize * pct) / 100
      return fallback
    }
    if (PIXELS.test(trimmed)) return Number.parseFloat(trimmed)
    const measured = trimmed && measure ? measure(trimmed) : Number.NaN
    if (measured > 0) return measured
  }
  return fallback
}

/**
 * Lay a CSS length out and read its size in pixels, for the units only the
 * browser can resolve: `vh`, `rem`, `em`, `calc()`.
 *
 * The probe sits in a box `containerSize` pixels along `axis`, so a percentage
 * inside `calc()` is a share of the same room a bare percentage is to
 * `resolveSize`. Both are absolutely positioned and the box clips, so nothing
 * in the container moves or scrolls while the probe is in it, and it is gone
 * again before the browser could paint it.
 *
 * @returns NaN when the browser rejects the value: it is not CSS, or not a
 *   length. 0 when it is, but there is no layout to measure it in (a container
 *   inside `display: none`).
 */
export function measureLength(
  container: HTMLElement,
  axis: 'width' | 'height',
  value: string,
  containerSize: number,
): number {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;top:0;left:0;padding:0;border:0;box-sizing:content-box'
  probe.style[axis] = value
  if (!probe.style[axis]) return Number.NaN

  const box = document.createElement('div')
  box.style.cssText =
    'position:absolute;top:0;left:0;overflow:hidden;visibility:hidden;pointer-events:none'
  box.style[axis] = `${Math.max(0, containerSize)}px`
  box.appendChild(probe)
  container.appendChild(box)
  try {
    return probe.getBoundingClientRect()[axis]
  } finally {
    container.removeChild(box)
  }
}

/**
 * The height an element takes in a column: its border box and its vertical
 * margins. 0 for an element that is absent or not displayed.
 */
export function outerHeight(el: Element | null | undefined): number {
  const height = el?.getBoundingClientRect().height
  if (!el || !height) return 0
  const style = getComputedStyle(el)
  return (
    height +
    (Number.parseFloat(style.marginTop) || 0) +
    (Number.parseFloat(style.marginBottom) || 0)
  )
}

/**
 * Pointer position relative to an element, correct under CSS transforms and
 * scrolling, which `offsetX` is not.
 */
export function pointerPosition(el: Element, event: MouseEvent | Touch): [number, number] {
  const rect = el.getBoundingClientRect()
  return [event.clientX - rect.left, event.clientY - rect.top]
}

export function escapeHtml(text: unknown): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Whether a usable DOM exists. Guards every render path so the bundle stays
 * importable under SSR.
 */
export function hasDom(): boolean {
  return typeof document !== 'undefined' && typeof window !== 'undefined'
}
