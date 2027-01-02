/**
 * Static export: the current view as a standalone SVG file or a PNG raster.
 *
 * The exported SVG must survive leaving the page, and on the page its
 * appearance comes from two different places: marks carry presentation
 * attributes (`fill` from the colour scale), while everything else is styled by
 * the injected stylesheet through classes and `--apexmaps-*` custom properties.
 * A serialized clone keeps the first and silently loses the second, which is
 * the classic broken map export: right shapes, wrong everything else.
 *
 * So the clone gets the *computed* style of every node inlined onto it, for a
 * whitelist of visual properties. Computed values have custom properties and
 * dark mode already resolved, so what leaves the page is what was on it, with
 * no second copy of the stylesheet to keep in sync.
 *
 * What this deliberately does not cover in P1: the legend and tooltips are
 * HTML outside the SVG, so the export is the map plot itself. Fonts are named,
 * not embedded; a viewer without the page's font falls back.
 *
 * @module export/Exporter
 */

import { SVG_NS } from '../utils/dom'

export interface ExportOptions {
  /**
   * Painted behind the map. SVG defaults to none (transparent, like the live
   * chart); PNG defaults to the container's own background so a dark-mode
   * screenshot does not arrive as text floating on nothing, falling back to
   * white.
   */
  background?: string
  /** PNG pixel-density multiplier. 2 survives print and retina. */
  scale?: number
  /** Without extension. Defaults to the map id, or `apexmaps`. */
  filename?: string
}

/**
 * The visual properties worth carrying, split by how CSS propagates them,
 * because that decides when a value can be omitted. Layout properties are
 * absent on purpose: geometry lives in attributes (`d`, `transform`,
 * `viewBox`) and the clone keeps attributes for free.
 *
 * Inherited properties are written on the root as the document's baseline and
 * on a descendant only where its computed value differs from its parent's.
 * Without that, every one of a large map's thousands of nodes carries an
 * identical blob of inherited values and the export balloons by a megabyte
 * saying nothing.
 */
const INHERITED = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  // Read as well as the pattern, because a flow's beads are positioned by their
  // offset and nothing else (`series/flow`). Without it every bead in an export
  // sits at the start of its route, which is not where the reader can see it. The
  // consequence is that two exports of a travelling map differ, and that is the
  // right way round: the export is meant to be what is on screen.
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'visibility',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'paint-order',
] as const

/** Not inherited, so "same as parent" proves nothing; compare to the initial value. */
const NON_INHERITED_INITIALS: Record<string, string[]> = {
  opacity: ['1'],
  display: ['inline', 'block'],
  'mix-blend-mode': ['normal'],
}

/**
 * Serialize the live SVG root into a standalone document.
 *
 * Walks the original and the clone in parallel: `querySelectorAll('*')` returns
 * document order, so index N in one is index N in the other, and an element's
 * parent has always been visited before it.
 *
 * `embedded` maps an image file's absolute URL to an inline copy of it, as
 * `embedImages` fetches them, and an image it names is written out as that copy.
 */
export function serializeSvg(
  root: SVGSVGElement,
  options: ExportOptions = {},
  embedded?: ReadonlyMap<string, string>,
): string {
  const clone = root.cloneNode(true) as SVGSVGElement

  const sources = [root, ...Array.from(root.querySelectorAll('*'))]
  const targets = [clone, ...Array.from(clone.querySelectorAll('*'))]

  // Computed styles of already-visited originals, so each parent lookup is a
  // map hit rather than a second getComputedStyle pass.
  const seen = new Map<Element, CSSStyleDeclaration>()

  for (let i = 0; i < sources.length; i++) {
    const source = sources[i]
    const computed = getComputedStyle(source)
    seen.set(source, computed)

    const style = (targets[i] as SVGElement | HTMLElement).style
    if (!style) continue

    const parent = source === root ? null : seen.get(source.parentElement as Element)

    for (const property of INHERITED) {
      const value = computed.getPropertyValue(property)
      // jsdom computes almost nothing for SVG; an empty value written out as
      // `fill:;` would be worse than the omission.
      if (!value) continue
      if (parent && parent.getPropertyValue(property) === value) continue
      style.setProperty(property, value)
    }

    for (const [property, initials] of Object.entries(NON_INHERITED_INITIALS)) {
      const value = computed.getPropertyValue(property)
      if (!value || initials.includes(value)) continue
      style.setProperty(property, value)
    }
  }

  // A standalone file has no enclosing document to inherit from.
  clone.setAttribute('xmlns', SVG_NS)
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')

  // Interaction residue that means nothing outside the page. The raised copy of
  // a hovered region's columns is one: the file is the map, not where the
  // pointer happened to be. Removed after the style walk, which pairs elements
  // by document order.
  clone.style.touchAction = ''
  clone.removeAttribute('tabindex')
  for (const lift of Array.from(clone.querySelectorAll('.apexmaps-column-lift'))) lift.remove()

  // Raster tiles stay behind. An SVG drawn as an image for the PNG path may not
  // fetch anything, and a file that needs a tile server, often a key, and for
  // header-signed tiles a page-local blob URL, does not open anywhere else.
  // Removed after the style walk, which pairs elements by document order.
  let tilesDrawn = false
  for (const layer of Array.from(clone.querySelectorAll('.apexmaps-layer-tiles'))) {
    if (layer.firstElementChild) tilesDrawn = true
    layer.remove()
  }

  // A story scene fades annotations in and out. The file shows the scene, not a
  // frame of the fade: one on its way out is already gone from it, and one on
  // its way in is written at full strength rather than at the 0 its first frame
  // holds. Also after the style walk, for the same pairing reason.
  for (const leaving of Array.from(clone.querySelectorAll('.apexmaps-annotation--exiting'))) {
    leaving.remove()
  }
  for (const entering of Array.from(clone.querySelectorAll('.apexmaps-annotation--entering'))) {
    ;(entering as SVGElement).style.removeProperty('opacity')
  }

  // The land under a point map gives way to the tiles by fading its fill (the
  // stylesheet's `apexmaps--tiles` rule), and the walk above faithfully copied
  // that transparency, or a frame of its fade, onto every base feature. With the
  // tiles left behind it would leave markers on a blank sheet, so the land gets
  // back the fill it has with no tiles: nothing but that rule sets a fill opacity
  // on a base feature, and dropping the inline value lets the attributes and the
  // parent's value decide again. Only when there were tiles to give way to, so a
  // map without them keeps whatever its own stylesheet says.
  if (tilesDrawn) {
    for (const land of Array.from(
      clone.querySelectorAll(".apexmaps-series[data-series='base'] .apexmaps-feature"),
    )) {
      ;(land as SVGElement).style.removeProperty('fill-opacity')
    }
  }

  // Image fills name their file by whatever URL the page was given, often a
  // relative one, which means nothing once the file has left the page. It is
  // written out absolute, so a downloaded SVG still finds it online, or as the
  // embedded copy when the PNG path has fetched one (see `embedImages`).
  const base = root.ownerDocument.baseURI
  const copies = new EmbeddedCopies(clone)
  for (const image of Array.from(clone.querySelectorAll('image'))) {
    const href = imageHref(image)
    if (!href || href.startsWith('data:')) continue
    const absolute = resolveUrl(href, base)
    const copy = embedded?.get(absolute)
    if (copy) {
      copies.place(image, absolute, copy)
      continue
    }
    image.setAttribute('href', absolute)
    image.setAttributeNS(XLINK_NS, 'xlink:href', absolute)
  }

  if (options.background) {
    const rect = clone.ownerDocument.createElementNS(SVG_NS, 'rect')
    rect.setAttribute('width', '100%')
    rect.setAttribute('height', '100%')
    rect.setAttribute('fill', options.background)
    clone.insertBefore(rect, clone.firstChild)
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`
}

const XLINK_NS = 'http://www.w3.org/1999/xlink'

/** An `<image>`'s source, under either spelling the renderer writes. */
function imageHref(image: Element): string | null {
  return image.getAttribute('href') || image.getAttributeNS(XLINK_NS, 'href')
}

/**
 * Writes each embedded image file into an export once, however many image
 * elements show it.
 *
 * An image fill draws one pattern per feature, each with its own `<image>`,
 * because each is pinned to that feature's box. Writing the data URI into every
 * one of them grew the markup with features times file size: 200 features
 * sharing a 1.5MB photo came to hundreds of megabytes, which the browser then
 * refused to decode, so the PNG export failed outright where it used to succeed
 * with flat colours. Instead the file goes into one `<symbol>`, and each image
 * becomes a `<use>` of it. A `<use>` of a symbol takes its `x`, `y`, `width` and
 * `height` as the symbol's viewport, and the image inside fills that viewport
 * at 100% with the original `preserveAspectRatio`, so each copy lands exactly
 * where its image was. One symbol per file and fit, since the fit lives on the
 * image inside.
 *
 * The copy is written under `href` only: the markup is for the browser's own
 * rasterizer, which reads it, and a second spelling would double the largest
 * string in the file for nothing.
 */
class EmbeddedCopies {
  private readonly ids = new Map<string, string>()
  private defs: Element | null = null

  constructor(private readonly clone: SVGSVGElement) {}

  place(image: Element, url: string, copy: string): void {
    const doc = this.clone.ownerDocument
    const fit = image.getAttribute('preserveAspectRatio')
    const key = `${fit ?? ''}\n${url}`
    let id = this.ids.get(key)
    if (!id) {
      id = `apexmaps-embedded-${this.ids.size}`
      this.ids.set(key, id)
      if (!this.defs) {
        this.defs = doc.createElementNS(SVG_NS, 'defs')
        this.clone.insertBefore(this.defs, this.clone.firstChild)
      }
      const symbol = doc.createElementNS(SVG_NS, 'symbol')
      symbol.setAttribute('id', id)
      const inner = doc.createElementNS(SVG_NS, 'image')
      inner.setAttribute('width', '100%')
      inner.setAttribute('height', '100%')
      if (fit) inner.setAttribute('preserveAspectRatio', fit)
      inner.setAttribute('href', copy)
      symbol.appendChild(inner)
      this.defs.appendChild(symbol)
    }

    // Everything else the image carried (its box, opacity, the inlined style)
    // moves to the `<use>`, which the copy inherits from.
    const use = doc.createElementNS(SVG_NS, 'use')
    for (const attr of Array.from(image.attributes)) {
      if (attr.localName === 'href' || attr.name === 'preserveAspectRatio') continue
      if (attr.namespaceURI) use.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
      else use.setAttribute(attr.name, attr.value)
    }
    use.setAttribute('href', `#${id}`)
    use.setAttributeNS(XLINK_NS, 'xlink:href', `#${id}`)
    image.replaceWith(use)
  }
}

/** `href` against the page, or as given when it will not parse as a URL. */
function resolveUrl(href: string, base: string): string {
  try {
    return new URL(href, base).href
  } catch {
    return href
  }
}

/**
 * Fetch every image file the map draws (image fills, today) as an inline data
 * URI, keyed by absolute URL for `serializeSvg`.
 *
 * The PNG path needs this and the SVG path does not. A rasterized SVG is loaded
 * as an image, and an SVG loaded as an image fetches nothing: an image fill that
 * names a file, even one on the page's own origin, would come out as its flat
 * background colour. Embedding the bytes is the only way the file reaches the
 * canvas. A file the page may display but not read (cross-origin without CORS)
 * cannot be embedded; it is reported through `onMissing` and left as a URL, so
 * its regions keep their background colour rather than failing the export.
 *
 * Tiles are skipped, since the export leaves them behind anyway, and each URL
 * is fetched once however many features share it.
 */
export async function embedImages(
  root: SVGSVGElement,
  onMissing?: (url: string) => void,
): Promise<Map<string, string>> {
  const embedded = new Map<string, string>()
  if (typeof fetch !== 'function') return embedded

  const base = root.ownerDocument.baseURI
  const urls = new Set<string>()
  for (const image of Array.from(root.querySelectorAll('image'))) {
    if (image.closest('.apexmaps-layer-tiles')) continue
    const href = imageHref(image)
    if (href && !href.startsWith('data:')) urls.add(resolveUrl(href, base))
  }

  await Promise.all(
    Array.from(urls, async (url) => {
      try {
        const response = await fetch(url)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        embedded.set(url, await blobToDataUrl(await response.blob()))
      } catch {
        onMissing?.(url)
      }
    }),
  )
  return embedded
}

/**
 * The first opaque background above (and including) the element, so a PNG of a
 * dark-mode map arrives dark rather than as pale strokes on transparency.
 */
export function inheritedBackground(element: Element | null): string | null {
  for (let node = element; node; node = node.parentElement) {
    const value = getComputedStyle(node).backgroundColor
    if (value && value !== 'transparent' && value !== 'rgba(0, 0, 0, 0)') return value
  }
  return null
}

/**
 * Rasterize SVG markup through an offscreen image and canvas.
 *
 * Everything the markup references must be inline: an SVG loaded as an image
 * fetches nothing. `serializeSvg` inlines the styles and `embedImages` the image
 * files, so the markup for this should come from both.
 */
export function rasterize(
  markup: string,
  { width, height, scale = 2 }: { width: number; height: number; scale?: number },
): Promise<Blob> {
  return new Promise((resolvePng, reject) => {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))

    let context: CanvasRenderingContext2D | null
    try {
      context = canvas.getContext('2d')
    } catch {
      context = null
    }
    if (!context) {
      reject(
        new Error(
          'PNG export needs a canvas 2d context, which this environment does not provide. ' +
            'Export SVG instead, or run in a browser.',
        ),
      )
      return
    }
    const ctx = context

    // An object URL keeps large maps off the data-URI size cliff; the data URI
    // remains as the fallback for environments without createObjectURL.
    const hasObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    const source = hasObjectUrl
      ? URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }))
      : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
    const release = () => {
      if (hasObjectUrl) URL.revokeObjectURL(source)
    }

    const image = new Image()
    image.onload = () => {
      try {
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => {
            release()
            if (blob) resolvePng(blob)
            else reject(new Error('The canvas produced no PNG data.'))
          }, 'image/png')
        } else {
          const dataUrl = canvas.toDataURL('image/png')
          release()
          resolvePng(dataUrlToBlob(dataUrl))
        }
      } catch (error) {
        release()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    }
    image.onerror = () => {
      release()
      reject(new Error('The browser could not decode the exported SVG as an image.'))
    }
    image.src = source
  })
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',')
  const mime = head.match(/data:([^;]+)/)?.[1] ?? 'image/png'
  const bytes = atob(body)
  const buffer = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i)
  return new Blob([buffer], { type: mime })
}

/** Trigger a client-side download without navigating. */
export function download(data: Blob | string, filename: string): void {
  const hasObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
  const isBlob = typeof data !== 'string'

  const href =
    isBlob && hasObjectUrl
      ? URL.createObjectURL(data)
      : isBlob
        ? '' // no way to reference a blob; caller should have passed a string fallback
        : data

  if (!href) throw new Error('This environment cannot create a download URL.')

  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()

  if (isBlob && hasObjectUrl) {
    // Not synchronously: the click's navigation may still be reading it.
    setTimeout(() => URL.revokeObjectURL(href), 1000)
  }
}

/** Blob → data URI, for `dataURI()` consumers embedding the image directly. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolveUri, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolveUri(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the exported blob.'))
    reader.readAsDataURL(blob)
  })
}
