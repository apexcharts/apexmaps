/**
 * The current scene, kept in the page's URL.
 *
 * Read once, when the map first renders, to pick the opening scene; written
 * after each scene lands. Written with `replaceState`, never `pushState`: a
 * reader scrolling through twelve scenes should not need twelve presses of
 * Back to leave the page. Three things are left exactly as they were: the
 * router's own `history.state`, every other parameter (byte for byte, not
 * re-encoded), and the hash. At the opening scene the parameter goes, so the
 * plain URL and the start of the story stay the same address.
 *
 * Writes trail by half a second and only the last one in that time is made.
 * Some engines start throwing after about a hundred `replaceState` calls in ten
 * seconds, and a reader flicking through a story gets there quickly.
 *
 * Hash routers (`#/page?scene=`) are not supported: the parameter is read from
 * and written to the search part of the URL only.
 *
 * @module story/DeepLink
 */

/** How long a write waits, gathering any later ones, in ms. */
export const WRITE_DELAY = 500

/** The value of `param` in a search string, or null when it is absent. */
export function readParam(search: string, param: string): string | null {
  try {
    return new URLSearchParams(search).get(param)
  } catch {
    return null
  }
}

/**
 * `href` with `param` set to `value`, or removed for null. Other parameters are
 * kept as written, in their order, and so is the hash.
 */
export function withParam(href: string, param: string, value: string | null): string {
  const hashAt = href.indexOf('#')
  const hash = hashAt >= 0 ? href.slice(hashAt) : ''
  const rest = hashAt >= 0 ? href.slice(0, hashAt) : href
  const queryAt = rest.indexOf('?')
  const base = queryAt >= 0 ? rest.slice(0, queryAt) : rest
  const query = queryAt >= 0 ? rest.slice(queryAt + 1) : ''
  const decode = (text: string) => {
    try {
      return decodeURIComponent(text.replace(/\+/g, ' '))
    } catch {
      return text
    }
  }
  const parts = query
    .split('&')
    .filter((part) => part !== '' && decode(part.split('=')[0]) !== param)
  if (value !== null) parts.push(`${encodeURIComponent(param)}=${encodeURIComponent(value)}`)
  return `${base}${parts.length ? `?${parts.join('&')}` : ''}${hash}`
}

export class DeepLink {
  readonly param: string
  private readonly _window: Window | null
  private _timer: ReturnType<typeof setTimeout> | null = null
  private _next: string | null = null
  private _due = false

  constructor(param: string, win: Window | null = typeof window !== 'undefined' ? window : null) {
    this.param = param
    this._window = win
  }

  /** The scene id the URL names, or null. */
  read(): string | null {
    return this._window ? readParam(this._window.location.search, this.param) : null
  }

  /** Put scene `id` in the URL, or take the parameter out for null, shortly. */
  write(id: string | null): void {
    this._next = id
    this._due = true
    if (this._timer !== null || !this._window) return
    this._timer = setTimeout(() => {
      this._timer = null
      this.flush()
    }, WRITE_DELAY)
  }

  /** Make the write waiting now, if any. */
  flush(): void {
    const win = this._window
    if (!win || !this._due) return
    this._due = false
    const href = win.location.href
    const next = withParam(href, this.param, this._next)
    if (next === href) return
    try {
      win.history.replaceState(win.history.state, '', next)
    } catch {
      // Throttled by the engine, or a sandboxed frame that refuses it. The URL
      // is a convenience; the story goes on without it.
    }
  }

  /** Drop any write still waiting. The URL is left as it is. */
  destroy(): void {
    if (this._timer !== null) clearTimeout(this._timer)
    this._timer = null
  }
}
