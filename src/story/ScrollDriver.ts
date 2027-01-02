/**
 * The scroll driver: the page's own scroll steps the story.
 *
 * Elements on the host page (the steps) each drive a scene. A step becomes
 * current once its top has crossed a line across the scroller, and the story
 * follows the current step. Two rules carry the design.
 *
 * **Geometry decides, the observer only wakes.** An IntersectionObserver
 * watching a thin band at the line is a cheap way to hear that something has
 * crossed it, but it is not a judge: a short step can cross the band between
 * two frames, and a jump (the End key, an anchor link, a `scrollTo`) crosses
 * every step at once without any of them ever intersecting. So each wake-up
 * runs one pass of measurements, at most once a frame, and the current step is
 * read off the positions: the step with the greatest top at or above the line.
 * The same pass runs when scrolling ends, which is what makes the landing exact
 * whatever the scroll did on the way.
 *
 * **The scroll position is the one source of truth.** A `goTo`, the controls
 * or a deep link bring the scene's step to the line instead of moving the map
 * behind the page's back, which the next measurement would only undo. While
 * that scroll runs the target is pinned, so a smooth scroll past three steps
 * starts one flight, not three.
 *
 * Only a change of the current scene is passed on, so steps a flick skips
 * never ask for anything.
 *
 * @module story/ScrollDriver
 */

import type { StoryDriver } from './Story'
import type { StepLine, StoryScrollDriver } from './resolve'

/** What the driver needs from the map and the story. */
export interface ScrollDriverHost {
  /** The map's container, whose own mutations are not the page's. */
  readonly element: HTMLElement
  /** Scene ids in order, for `data-scene`. */
  ids(): readonly string[]
  /** The scene the page shows before any step has crossed the line. */
  initial(): number
  /** Ask for a scene, because the scroll reached it. */
  request(index: number): void
  warn(message: string): void
  reducedMotion(): boolean
}

/** The longest a scroll the driver started holds its target, in ms. */
const PIN_CAP = 1500
/** A `scrollend` this soon after the driver scrolled belongs to a scroll before it. */
const PIN_SETTLE = 100
/** Where `scrollend` is missing: this long without a scroll event counts as the end. */
const SCROLL_IDLE = 120

/**
 * The current step, by position: the one, in document order, with the
 * greatest top at or above the line. A step in a gap between two stays current
 * until the next crosses, and stacked or overlapping steps are never
 * ambiguous (a later one with the same top wins).
 *
 * At the end of the scroll, steps the page is too short to bring up to the
 * line are still reached: the last step whose top is on screen at all is
 * current, if that is further on.
 *
 * @param tops Each step's top, in the same coordinates as `line`.
 * @param end Set when the scroller is at its end: where its visible area stops.
 * @returns The step's index, or -1 when none has crossed the line yet.
 */
export function activeStep(
  tops: readonly number[],
  line: number,
  end?: { bottom: number },
): number {
  let active = -1
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= line && (active < 0 || tops[i] >= tops[active])) active = i
  }
  if (end) {
    for (let i = tops.length - 1; i > active; i--) {
      if (tops[i] < end.bottom) return i
    }
  }
  return active
}

/**
 * Which scene each step drives. With `data-scene` on any step, steps bind by
 * scene id; otherwise step n drives scene n.
 *
 * @param named Each step's `data-scene`, or null where it has none.
 * @returns The scene per step (-1 for one that drives none), and what to warn.
 */
export function bindSteps(
  named: readonly (string | null)[],
  ids: readonly string[],
  initial: number,
): { scenes: number[]; warnings: string[] } {
  const warnings: string[] = []
  let scenes: number[]
  const bound = named.filter((id) => id !== null).length
  if (!bound) {
    scenes = named.map((_, i) => (i < ids.length ? i : -1))
    if (named.length > ids.length) {
      warnings.push(
        `story.scroll found ${named.length} steps for ${ids.length} scenes, so the last ${named.length - ids.length} drive no scene.`,
      )
    }
  } else {
    if (bound < named.length) {
      warnings.push(
        `${named.length - bound} of the story steps have no data-scene while others do, so they drive no scene. Give every step one, or none.`,
      )
    }
    const unknown = new Set<string>()
    scenes = named.map((id) => {
      if (id === null) return -1
      const index = ids.indexOf(id)
      if (index < 0) unknown.add(id)
      return index
    })
    for (const id of unknown) {
      warnings.push(`a story step has data-scene ${JSON.stringify(id)}, which names no scene.`)
    }
  }
  // The opening scene is reached at the top, before any step crosses the line.
  const unreachable = ids.filter((_, i) => i !== initial && !scenes.includes(i))
  if (named.length && unreachable.length) {
    warnings.push(
      `no story step leads to ${unreachable.map((id) => JSON.stringify(id)).join(', ')}, so scrolling never reaches ${unreachable.length > 1 ? 'them' : 'it'}.`,
    )
  }
  return { scenes, warnings }
}

/** `line` as pixels down from the top of a scroller `height` tall. */
export function lineOffset(line: StepLine, height: number): number {
  return 'px' in line ? line.px : line.fraction * height
}

/** The scroller as the measurements see it, in viewport coordinates. */
interface Frame {
  top: number
  height: number
  line: number
  atStart: boolean
  atEnd: boolean
}

export class ScrollDriver implements StoryDriver {
  private readonly _host: ScrollDriverHost
  private readonly _options: StoryScrollDriver
  private readonly _abort = new AbortController()
  /** The listeners on the scroller, which change with it. */
  private _scrollAbort: AbortController | null = null
  /** The element that scrolls, or null for the page. */
  private _scroller: HTMLElement | null = null
  /** Whether the scroller is found from the steps rather than named. */
  private _autoFind = false
  /** Where the steps are looked for. */
  private _searchRoot: ParentNode | null = null
  /** The steps that drive a scene, in document order, and the scene each drives. */
  private _steps: Element[] = []
  private _scenes: number[] = []
  /** The scene last passed on, or accepted as the page's. */
  private _last = -1
  /** A scroll the driver started: its scene, and since when. */
  private _pin: { scene: number; at: number } | null = null
  private _pinTimer: ReturnType<typeof setTimeout> | null = null
  /** A step that took focus: it stays current until the scroll moves on. */
  private _focus: { scene: number; geometric: number } | null = null
  /** The scroll has stopped, so a pin that has not arrived is let go. */
  private _settled = false
  private _frame: number | null = null
  private _idleTimer: ReturnType<typeof setTimeout> | null = null
  private _requery = false
  private _io: IntersectionObserver | null = null
  private _resize: ResizeObserver | null = null
  private _mutations: MutationObserver | null = null
  /** Steps this driver marked `aria-current`, so it only ever clears its own. */
  private readonly _marked = new Set<Element>()
  private _current = -1
  private _warnedEnd = false
  private _destroyed = false

  constructor(host: ScrollDriverHost, options: StoryScrollDriver) {
    this._host = host
    this._options = options
  }

  private get _doc(): Document {
    return this._host.element.ownerDocument
  }

  /**
   * Find the steps and the scroller, start watching, and read the scene the
   * page is on now, which the story opens on.
   */
  attach(): number {
    this._findScroller()
    this._query(true)
    if (!this._steps.length) {
      this._host.warn(
        `story.scroll.steps ${JSON.stringify(this._options.steps)} matched nothing, so scrolling does not step the story. Steps added later are picked up.`,
      )
    }
    if (this._autoFind) this._scroller = this._autoScroller()
    this._listen()
    this._observe()
    this._last = this._measure().scene
    return this._last
  }

  /** Whether the scroller is at its very start, where a deep link may move it. */
  atStart(): boolean {
    return this._frameNow().atStart
  }

  /**
   * Bring scene `index`'s step to the line at once, with no pin, for the
   * opening scene a deep link names.
   */
  jump(index: number): boolean {
    const delta = this._deltaFor(index)
    if (delta === null) return false
    this._scrollBy(delta, 'instant')
    this._last = index
    return true
  }

  route(index: number): boolean {
    if (this._destroyed) return false
    const delta = this._deltaFor(index)
    if (delta === null) {
      // No step leads there: the scene lands on its own, and the page keeps
      // whatever it shows until the scroll next changes scene.
      this._last = this._measure().scene
      return false
    }
    this._focus = null
    this._last = index
    this._pin = { scene: index, at: now() }
    this._settled = false
    if (this._pinTimer !== null) clearTimeout(this._pinTimer)
    this._pinTimer = setTimeout(() => {
      this._pinTimer = null
      this._settled = true
      this._schedule()
    }, PIN_CAP)
    if (Math.abs(delta) >= 1) {
      this._scrollBy(delta, this._host.reducedMotion() ? 'instant' : 'smooth')
    }
    this._schedule()
    return true
  }

  refresh(): void {
    this._requery = true
    this._schedule()
  }

  /** Mark the steps of scene `index` as the current ones. */
  setCurrent(index: number): void {
    this._current = index
    this._mark()
  }

  destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    this._abort.abort()
    this._io?.disconnect()
    this._resize?.disconnect()
    this._mutations?.disconnect()
    this._io = this._resize = this._mutations = null
    if (this._frame !== null) cancelAnimationFrame(this._frame)
    if (this._pinTimer !== null) clearTimeout(this._pinTimer)
    if (this._idleTimer !== null) clearTimeout(this._idleTimer)
    this._frame = this._pinTimer = this._idleTimer = null
    for (const step of this._marked) step.removeAttribute('aria-current')
    this._marked.clear()
    this._steps = []
  }

  // --- finding things ---------------------------------------------------------

  /** A named container, or nothing yet: `'auto'` is found from the first step. */
  private _findScroller(): void {
    const { container } = this._options
    this._scroller = null
    this._autoFind = container === 'auto'
    if (container === 'auto' || container === 'page') return
    const found = this._select(container, (root, selector) => root.querySelector(selector))
    if (!(found instanceof HTMLElement)) {
      if (found !== undefined) {
        this._host.warn(
          `story.scroll.container ${JSON.stringify(container)} matched nothing, so the scroller is found from the steps.`,
        )
      }
      this._autoFind = true
      return
    }
    const { overflowY } = getComputedStyle(found)
    if (!/(auto|scroll|overlay)/.test(overflowY)) {
      this._host.warn(
        `story.scroll.container ${JSON.stringify(container)} does not scroll (its overflow-y is ${overflowY}), so its steps may never move past the line.`,
      )
    }
    this._scroller = found
  }

  /**
   * Run a query where the steps live: inside the named container, else in the
   * map's own root (the document, or the shadow root it renders in), else, for
   * a map in a shadow root with its narrative outside, in the document.
   *
   * @returns The query's result; undefined when the selector is not valid.
   */
  private _select<T>(
    selector: string,
    query: (root: ParentNode, selector: string) => T,
  ): T | undefined {
    const empty = (value: T) => value == null || (value as { length?: number }).length === 0
    try {
      if (this._scroller) {
        this._searchRoot = this._scroller
        return query(this._scroller, selector)
      }
      const root = this._host.element.getRootNode() as Document | ShadowRoot
      this._searchRoot = root
      const found = query(root, selector)
      if (!empty(found) || !(root instanceof ShadowRoot)) return found
      this._searchRoot = this._doc
      return query(this._doc, selector)
    } catch {
      this._host.warn(`story.scroll selector ${JSON.stringify(selector)} is not a valid selector.`)
      return undefined
    }
  }

  /** Look the steps up, bind them to scenes, and say what does not add up. */
  private _query(report: boolean): boolean {
    const found = this._select(this._options.steps, (root, selector) => [
      ...root.querySelectorAll(selector),
    ])
    const all = (found ?? []).filter((step) => !this._host.element.contains(step))
    const { scenes, warnings } = bindSteps(
      all.map((step) => step.getAttribute('data-scene')),
      this._host.ids(),
      this._host.initial(),
    )
    if (report || all.length) for (const warning of warnings) this._host.warn(warning)
    const steps = all.filter((_, i) => scenes[i] >= 0)
    const bound = scenes.filter((scene) => scene >= 0)
    const changed =
      steps.length !== this._steps.length || steps.some((step, i) => step !== this._steps[i])
    this._steps = steps
    this._scenes = bound
    if (changed) this._mark()
    return changed
  }

  /**
   * The nearest ancestor of the first step that scrolls, walking the flattened
   * tree (through slots and out of shadow roots), or null for the page.
   */
  private _autoScroller(): HTMLElement | null {
    let node: Node | null = this._steps[0] ?? null
    const top = this._doc.scrollingElement ?? this._doc.documentElement
    while (node) {
      const slot = (node as Element).assignedSlot as Node | null | undefined
      node = slot ?? node.parentNode ?? null
      if (node instanceof ShadowRoot) node = node.host
      if (!(node instanceof HTMLElement) || node === top || node === this._doc.body) continue
      const { overflowY } = getComputedStyle(node)
      if (/(auto|scroll|overlay)/.test(overflowY) && node.scrollHeight > node.clientHeight) {
        return node
      }
    }
    return null
  }

  // --- watching ---------------------------------------------------------------

  private _listen(): void {
    const { signal } = this._abort
    this._bindScroller()
    // Focus in a step makes it current, for a reader tabbing through links in
    // the narrative. Composed, so a step inside a shadow root is found too.
    this._doc.addEventListener('focusin', (event) => this._onFocus(event), { signal })

    if (typeof MutationObserver !== 'undefined') {
      const watched = this._scroller ?? this._searchRoot
      const node = watched instanceof Document ? (watched.body ?? watched.documentElement) : watched
      if (node) {
        // Only what can change the set of steps: a step (or something holding
        // one) arriving, or a step leaving. The map redraws itself, and parks
        // text it measures on the page, many times a second, and none of that
        // is worth a look at the steps.
        this._mutations = new MutationObserver((records) => {
          const arrived = records.some((record) =>
            [...record.addedNodes].some((node) => this._holdsStep(node)),
          )
          if (arrived || this._steps.some((step) => !step.isConnected)) this.refresh()
        })
        this._mutations.observe(node as Node, { childList: true, subtree: true })
      }
    }
  }

  /**
   * Listen to the scroller: the end of each scroll, and its size. Again when
   * the scroller is found later, from steps that arrived after the map.
   */
  private _bindScroller(): void {
    this._scrollAbort?.abort()
    this._resize?.disconnect()
    this._resize = null
    const abort = new AbortController()
    this._scrollAbort = abort
    this._abort.signal.addEventListener('abort', () => abort.abort())
    const { signal } = abort
    const view = this._doc.defaultView
    const target: EventTarget | null = this._scroller ?? view
    if (!target || !view) return
    if ('onscrollend' in view) {
      target.addEventListener('scrollend', () => this._onScrollEnd(), { signal })
    } else {
      // No `scrollend` here: a passive listener that only resets a timer, so
      // it does nothing per frame, and stands in for the end of the scroll.
      target.addEventListener(
        'scroll',
        () => {
          if (this._idleTimer !== null) clearTimeout(this._idleTimer)
          this._idleTimer = setTimeout(() => {
            this._idleTimer = null
            this._onScrollEnd()
          }, SCROLL_IDLE)
        },
        { passive: true, signal },
      )
    }
    if (this._scroller && typeof ResizeObserver !== 'undefined') {
      this._resize = new ResizeObserver(() => this._onResize())
      this._resize.observe(this._scroller)
    } else {
      view.addEventListener('resize', () => this._onResize(), { signal })
    }
  }

  /**
   * The wake-up: a band two pixels tall at the line. Its root is the scroller,
   * or the document, never null: in a cross-origin frame (which is how most
   * publishing systems embed a story) a null root is the top window's
   * viewport, and the margins that place the band are ignored there.
   */
  private _observe(): void {
    this._io?.disconnect()
    this._io = null
    if (typeof IntersectionObserver === 'undefined' || !this._steps.length) return
    const frame = this._frameNow()
    const above = Math.max(0, Math.round(frame.line - frame.top))
    const below = Math.max(0, Math.round(frame.height - above - 2))
    const options = {
      root: this._scroller ?? this._doc,
      rootMargin: `${-above}px 0px ${-below}px 0px`,
      threshold: 0,
    }
    try {
      this._io = new IntersectionObserver(() => this._schedule(), options)
    } catch {
      // An engine that takes no document as a root.
      this._io = new IntersectionObserver(() => this._schedule(), { ...options, root: null })
    }
    for (const step of this._steps) this._io.observe(step)
  }

  /** Whether `node`, outside the map, is a step or holds one. */
  private _holdsStep(node: Node): boolean {
    if (node.nodeType !== 1 || this._host.element.contains(node)) return false
    const element = node as Element
    try {
      const { steps } = this._options
      return element.matches(steps) || element.querySelector(steps) !== null
    } catch {
      return false
    }
  }

  private _onScrollEnd(): void {
    if (this._pin && now() - this._pin.at < PIN_SETTLE) return
    this._settled = true
    this._schedule()
  }

  private _onResize(): void {
    this._observe()
    this._schedule()
  }

  private _onFocus(event: Event): void {
    const path = event.composedPath()
    const step = this._steps.find((s) => path.includes(s))
    if (!step) return
    const scene = this._scenes[this._steps.indexOf(step)]
    this._focus = { scene, geometric: this._measure().scene }
    if (scene !== this._last && !this._pin) {
      this._last = scene
      this._host.request(scene)
    }
  }

  private _schedule(): void {
    if (this._frame !== null || this._destroyed) return
    this._frame = requestAnimationFrame(() => {
      this._frame = null
      this._reconcile()
    })
  }

  // --- deciding ---------------------------------------------------------------

  private _reconcile(): void {
    if (this._destroyed) return
    if (this._requery) {
      this._requery = false
      if (this._query(false)) {
        if (this._autoFind && !this._scroller) {
          this._scroller = this._autoScroller()
          if (this._scroller) this._bindScroller()
        }
        this._observe()
      }
    }
    const { scene, frame } = this._measure()
    const settled = this._settled
    this._settled = false

    if (this._pin) {
      const pinned = this._pin.scene
      if (scene !== pinned && !settled) return
      this._pin = null
      if (this._pinTimer !== null) clearTimeout(this._pinTimer)
      this._pinTimer = null
      // Stopped short at an end of the scroll: the step could not come all
      // the way to the line, so the scene that was asked for stands.
      if (scene !== pinned && (frame.atEnd || frame.atStart)) {
        this._last = scene
        return
      }
    }

    let next = scene
    if (this._focus) {
      if (scene === this._focus.geometric) next = this._focus.scene
      else this._focus = null
    }
    if (next !== this._last) {
      this._last = next
      this._host.request(next)
    }
  }

  /** The scene the scroll position shows. */
  private _measure(): { scene: number; frame: Frame } {
    const frame = this._frameNow()
    const tops = this._steps.map((step) => step.getBoundingClientRect().top)
    const end = frame.atEnd && !frame.atStart ? { bottom: frame.top + frame.height } : undefined
    const step = activeStep(tops, frame.line, end)
    if (end && tops.length && tops[tops.length - 1] > frame.line && !this._warnedEnd) {
      this._warnedEnd = true
      this._host.warn(
        'the last story steps cannot scroll up to the line, so they only become current at the end of the page. Leave some space after the last step.',
      )
    }
    return { scene: step < 0 ? this._host.initial() : this._scenes[step], frame }
  }

  private _frameNow(): Frame {
    const scroller = this._scroller
    let top = 0
    let height: number
    let scrollTop: number
    let scrollHeight: number
    if (scroller) {
      const rect = scroller.getBoundingClientRect()
      top = rect.top + scroller.clientTop
      height = scroller.clientHeight
      scrollTop = scroller.scrollTop
      scrollHeight = scroller.scrollHeight
    } else {
      const doc = this._doc
      const page = (doc.scrollingElement ?? doc.documentElement) as HTMLElement
      height = doc.documentElement.clientHeight || doc.defaultView?.innerHeight || 0
      scrollTop = page.scrollTop
      scrollHeight = page.scrollHeight
    }
    return {
      top,
      height,
      line: top + lineOffset(this._options.line, height),
      atStart: scrollTop <= 0,
      atEnd: scrollHeight > height && scrollTop + height >= scrollHeight - 1,
    }
  }

  /** How far to scroll to bring scene `index` to the line, or null when no step leads there. */
  private _deltaFor(index: number): number | null {
    const frame = this._frameNow()
    const at = this._scenes.indexOf(index)
    if (at >= 0) return this._steps[at].getBoundingClientRect().top - frame.line
    // The opening scene with no step of its own is what the top shows: back
    // to just before the first step reaches the line.
    if (index === this._host.initial() && this._steps.length) {
      const first = this._steps[0].getBoundingClientRect().top
      return Math.min(0, first - frame.line - 1)
    }
    return null
  }

  private _scrollBy(top: number, behavior: 'smooth' | 'instant'): void {
    const target = this._scroller ?? this._doc.defaultView
    try {
      target?.scrollBy({ top, behavior: behavior as ScrollBehavior })
    } catch {
      // An engine without scroll options: an instant jump is still a landing.
      target?.scrollBy(0, top)
    }
  }

  private _mark(): void {
    for (const step of this._marked) {
      if (this._scenes[this._steps.indexOf(step)] !== this._current) {
        step.removeAttribute('aria-current')
        this._marked.delete(step)
      }
    }
    this._steps.forEach((step, i) => {
      if (this._scenes[i] !== this._current || this._marked.has(step)) return
      step.setAttribute('aria-current', 'step')
      this._marked.add(step)
    })
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}
