/**
 * The story controller: `map.story`.
 *
 * Three parts, in the order a scene change runs through them.
 *
 * **The scheduler** is latest wins. A request moves the target at once and
 * announces it, the request it replaced learns at once that it lost, and the
 * work is started on a microtask, so a burst of requests in one task runs one
 * apply, for the last of them. Each apply holds a token, and checks it after
 * every await: once a newer apply has started, an older one touches nothing
 * more. That is what makes a flick through five scenes, a reversal in the
 * middle of a drill, or a jump across the whole story land exactly on the
 * scene last asked for.
 *
 * **The sequencer** brings the live map to a scene in a fixed order: level
 * (layout, then drill trail), then data, selection and annotations, then the
 * camera. Each step is compared against the live map, never against the scene
 * before, and skipped when it already matches, so a reader's pan, a click or a
 * host call in between is simply corrected by the next scene.
 *
 * **The motion policy** decides how much of that animates. Whatever it
 * decides, the order is the same, so the map lands in the same state: a cut is
 * the same route with no time taken, which is also what the tests compare
 * every other route against.
 *
 * The engine talks to the map only through `StoryHost`, so it never reaches
 * into the map's private state, and could move to an entry of its own without
 * changing anything here.
 *
 * @module story/Story
 */

import { fillTemplate } from './util'
import type {
  ApexMapsEventMap,
  ApexMapsEventName,
  SceneTrigger,
  Series,
  StoryScene,
  ViewTransition,
} from '../types'
import type { AnnotationFilter } from '../components/Annotations'
import type { DrawnLayout, SceneLayout, SceneState, StoryResolution } from './resolve'

/** How much of a scene change animates. */
export type StoryMotion = 'cut' | 'brisk' | 'full'

/** The live map, as far as a scene is concerned. */
export interface StoryLive {
  /**
   * The layout the map is configured to draw, or null for real boundaries.
   * May be an options object, so compare it with `StoryHost.sameLayout`.
   */
  layout: DrawnLayout | null
  /** The layout word the story last set, or null if it left `geo.layout` to decide. */
  layoutMarker: SceneLayout | null
  drillPath: readonly string[]
  /** Sorted. */
  selection: readonly string[]
  /** The scene series last drawn, or null when the configured ones are. */
  seriesDrawn: readonly Series[] | null
  /** The scene series the config holds now, drawn or not. */
  seriesOverlay: readonly Series[] | null
}

/** A camera move, worked out against the level on screen. */
export interface CameraPlan {
  /** Whether landing there turns the sphere. */
  turns: boolean
  /** Whether the map is already there. */
  matches: boolean
  /** The plot size the plan was measured at. */
  size: readonly [number, number]
}

/** What the map offers the engine. See the module notes. */
export interface StoryHost {
  readonly destroyed: boolean
  live(): StoryLive
  /**
   * Stop whatever stale work could still change the map, so the live state can
   * be read. Returns a change already heading where `state` is, to wait for
   * rather than repeat.
   */
  quiesce(state: SceneState): Promise<unknown> | null
  setLayout(layout: SceneLayout | null, motion: 'cut' | 'full'): Promise<boolean>
  drillToPath(
    keys: readonly string[],
    motion: 'cut' | 'full',
    alive: () => boolean,
  ): Promise<string[]>
  /** Lay the scene series over the config, and draw them unless a level change is about to. */
  setSeries(series: readonly Series[] | null, redraw: boolean): void
  setSelection(keys: readonly string[]): void
  /** Show the story-owned annotations `filter` names. A no-op when nothing changes. */
  setAnnotations(filter: AnnotationFilter | null, animate: boolean): void
  /** What the map says about the scene it shows, or null for nothing. A no-op when unchanged. */
  setSceneText(text: string | null, description: string | undefined): void
  /** Work out the camera move into `state`'s view. */
  planCamera(state: SceneState): CameraPlan | null
  moveCamera(
    state: SceneState,
    transition: ViewTransition,
    duration: number | undefined,
    ease: string | undefined,
  ): Promise<boolean>
  /** Whether motion is off for this change (reduced motion, no animations, past the budget, hidden). */
  motionOff(): boolean
  /** Whether a level change or a layout is on its way. */
  busy(): boolean
  /** Whether the motion budget leaves out turning the sphere, which reprojects every path. */
  cheapTurns(): boolean
  plotSize(): readonly [number, number]
  /** Enough of the live map to tell later whether the reader has moved it. */
  snapshot(): unknown
  sameAsSnapshot(snapshot: unknown): boolean
  /** The announcement a level change would have made. */
  levelAnnouncement(): string
  announce(message: string): void
  text(): { scene: string; sceneLabelled: string }
  emit<K extends ApexMapsEventName>(event: K, payload: ApexMapsEventMap[K]): void
  /** Whether two `layout` values ask for the same picture (`core/Layout` `sameLayout`). */
  sameLayout(a: unknown, b: unknown): boolean
  /** The map itself, as event payloads carry it. */
  readonly instance: unknown
}

/**
 * What drives the story from the page: the scroll driver, when there is one.
 * In a scroll story the page's scroll position is the one source of truth, so
 * a request from anywhere else brings its step to the line as well, and the
 * scroll that follows agrees with the scene instead of undoing it.
 */
export interface StoryDriver {
  /** Bring scene `index`'s step to the line. False when no step leads to it. */
  route(index: number): boolean
  /** Look for the steps again. */
  refresh(): void
}

/** Why playback started or stopped, as `autoplayChange` reports it. */
export type PlaybackReason = ApexMapsEventMap['autoplayChange']['reason']

/** The triggers whose landing is announced. A scroll reader is reading the step, and playback rotates. */
const ANNOUNCED: ReadonlySet<SceneTrigger> = new Set(['controls', 'keyboard', 'api', 'deepLink'])

/** The triggers that land as a cut: the opening scene and a re-apply after the options changed. */
const CUT_TRIGGERS: ReadonlySet<SceneTrigger> = new Set(['start', 'options', 'deepLink'])

interface Deferred {
  promise: Promise<boolean>
  resolve: (landed: boolean) => void
}

function deferred(): Deferred {
  let resolve: (landed: boolean) => void = () => {}
  const promise = new Promise<boolean>((done) => (resolve = done))
  let settled = false
  return {
    promise,
    resolve: (landed) => {
      if (settled) return
      settled = true
      resolve(landed)
    },
  }
}

/** One request: which scene, why, and how it asked to travel. */
interface Request {
  trigger: SceneTrigger
  transition?: ViewTransition
  /** A re-apply of the scene already current, which announces nothing. */
  silent: boolean
  /** Land as a cut, whatever the policy says. */
  cut: boolean
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i])
}

export class Story {
  private readonly _host: StoryHost
  private _resolution: StoryResolution
  /** The target: the scene the last `sceneChange` announced. */
  private _index: number
  /** The scene the map last landed on, or -1. */
  private _landed = -1
  /** What the map looked like when it landed, for `settled`. */
  private _snapshot: unknown = null
  /** Whether that landing was exact, rather than with a view the reader had taken. */
  private _exact = false
  /** The promise of the request in flight, if one is. */
  private _pending: Deferred | null = null
  private _request: Request = { trigger: 'start', silent: false, cut: true }
  /** Bumped by every apply and by `destroy`; an apply whose token is stale stops. */
  private _token = 0
  private _flushQueued = false
  private _applying = false
  /** The apply about to run cuts one short, which calls for a brisk one. */
  private _interrupted = false
  private _started = false
  /**
   * The scene in flight was asked for again. When it lands it is checked
   * against the live map, and applied once more if something (a reader's
   * click, a host call) moved the map off it on the way.
   */
  private _recheck = false
  /** Settles when the opening scene lands, or is replaced before it does. */
  private readonly _start = deferred()
  /** The promise of the last goTo before the first render, which `_start` settles. */
  private _early: Deferred | null = null
  /** Whether playback runs: wanted, and nothing holding it. */
  private _playing = false
  /** Whether playback is wanted, by the reader, the page or the options. */
  private _wanted = false
  /**
   * What holds playback for now without cancelling it: a pointer over the map,
   * a hidden tab, a map scrolled out of view. Playback resumes once each has
   * let go, unlike a pause, which lasts until the next play.
   */
  private readonly _holds = new Set<string>()
  /** Play was asked for on the last scene of a story that ends: start over once it runs. */
  private _restart = false
  private _driver: StoryDriver | null = null
  private _dwellTimer: ReturnType<typeof setTimeout> | null = null
  private _destroyed = false

  constructor(host: StoryHost, resolution: StoryResolution) {
    this._host = host
    this._resolution = resolution
    this._index = resolution.initial
  }

  // --- state ----------------------------------------------------------------

  /** The target scene's index: what the last `sceneChange` announced. */
  get index(): number {
    return this._index
  }

  /** The target scene's id. */
  get id(): string {
    return this._state(this._index)?.id ?? ''
  }

  /** The target scene as the options wrote it. */
  get scene(): Readonly<StoryScene> {
    return this._state(this._index)?.scene ?? { id: '' }
  }

  get count(): number {
    return this._resolution.states.length
  }

  /**
   * Whether playback is running. False while something holds it (a pointer
   * over the map, a hidden tab), though it resumes by itself once that ends.
   */
  get playing(): boolean {
    return this._playing
  }

  /** Whether playback is wanted, held or not: what a play button shows. @internal */
  get wantsToPlay(): boolean {
    return this._wanted
  }

  /** Whether `next()` after the last scene goes to the first. @internal */
  get loop(): boolean {
    return this._resolution.loop
  }

  /** The scene the story opens on, and which a deep link leaves out of the URL. @internal */
  get initial(): number {
    return this._resolution.initial
  }

  /** Every scene's id, in order. @internal */
  get ids(): readonly string[] {
    return this._resolution.states.map((state) => state.id)
  }

  /** `Scene 2 of 7: India`, as the locale words it, for scene `index`. @internal */
  sceneName(index: number): string {
    const state = this._state(index)
    return state ? this._sceneText(state) : ''
  }

  /**
   * Whether the map shows the target scene as it landed: false while a change
   * is still on its way, and once the reader has moved the view, drilled or
   * selected away from it.
   */
  get settled(): boolean {
    const landed = this._started && !this._pending && this._landed === this._index
    return landed && this._exact && this._host.sameAsSnapshot(this._snapshot)
  }

  /** Whether a scene change is on its way. @internal */
  get changing(): boolean {
    return this._pending !== null
  }

  /** Settles once the opening scene has landed (true) or been replaced first (false). @internal */
  get opening(): Promise<boolean> {
    return this._start.promise
  }

  // --- commands ---------------------------------------------------------------

  /**
   * Go to a scene, by id or index.
   *
   * Resolves true once the map has landed on it, and false if a newer request
   * replaced it first, the map was destroyed, or no scene has that id. Asking
   * for the scene already on its way hands back the same promise; asking for
   * the one already landed puts it back exactly (undoing a reader's pan, say)
   * and announces nothing. A goTo made from a `sceneChange` listener replaces
   * the request that listener heard about, which then resolves false.
   *
   * `transition: 'jump'` lands the whole scene as a cut, not just the view.
   */
  goTo(scene: string | number, options: { transition?: ViewTransition } = {}): Promise<boolean> {
    const index = this._indexOf(scene)
    if (index < 0) return Promise.resolve(false)
    return this.request(index, 'api', options.transition)
  }

  /** The next scene. False at the last, unless the story loops. */
  next(): Promise<boolean> {
    const index = this._index + 1
    if (index < this.count) return this.request(index, 'api')
    return this._resolution.loop && this.count ? this.request(0, 'api') : Promise.resolve(false)
  }

  /** The previous scene. False at the first, unless the story loops. */
  prev(): Promise<boolean> {
    const index = this._index - 1
    if (index >= 0) return this.request(index, 'api')
    return this._resolution.loop && this.count
      ? this.request(this.count - 1, 'api')
      : Promise.resolve(false)
  }

  /**
   * Start playback: each scene holds for its dwell once it has landed, then the
   * next one follows. At the last scene playback stops, unless the story loops;
   * playing again from there starts over from the first.
   */
  play(): this {
    this.setPlaying(true, 'api')
    return this
  }

  /** Stop playback, leaving the map on the scene it is on. Lasts until the next play. */
  pause(): this {
    this.setPlaying(false, 'api')
    return this
  }

  /**
   * Look for `scroll.steps` again, for narrative mounted after the map. Steps
   * added or removed later are found on their own; this is for a page that
   * knows it has just changed them and wants the story to follow at once.
   */
  refresh(): this {
    this._driver?.refresh()
    return this
  }

  /**
   * Want playback or not, for `reason`. A pause is sticky: nothing but another
   * play starts it again.
   *
   * @internal
   */
  setPlaying(on: boolean, reason: PlaybackReason): void {
    if (this._destroyed || (on && this.count < 2) || on === this._wanted) return
    this._wanted = on
    // Played from the last scene of a story that ends: it starts over.
    this._restart = on && this._index === this.count - 1 && !this._resolution.loop
    this._updatePlayback(reason)
  }

  /**
   * Hold playback for `name`, or let it go. Playback wanted and held resumes
   * once nothing holds it.
   *
   * @internal
   */
  hold(name: string, on: boolean, reason: PlaybackReason): void {
    if (on === this._holds.has(name)) return
    if (on) this._holds.add(name)
    else this._holds.delete(name)
    this._updatePlayback(reason)
  }

  /**
   * Let go of every hold at once, for playback rules taken away. Reports
   * nothing unless playback, wanted all along, runs again.
   *
   * @internal
   */
  clearHolds(): void {
    if (!this._holds.size) return
    this._holds.clear()
    this._updatePlayback('api')
  }

  /**
   * Hand the story a driver that owns the page's scroll, or take it away.
   *
   * @internal
   */
  drive(driver: StoryDriver | null): void {
    this._driver = driver
  }

  // --- the scheduler --------------------------------------------------------

  /**
   * Ask for scene `index`, for `trigger`. The internal entry every driver shares.
   *
   * @internal
   */
  request(index: number, trigger: SceneTrigger, transition?: ViewTransition): Promise<boolean> {
    if (this._destroyed || !this._state(index)) return Promise.resolve(false)
    // Before the first render there is nothing to move yet: this only picks
    // the scene the render opens on. Each pick still has its own promise, so
    // one a later pick replaced answers false, as it would after the render.
    if (!this._started) {
      if (index === this._index && this._early) return this._early.promise
      this._early?.resolve(false)
      const early = deferred()
      this._early = early
      this._index = index
      void this._start.promise.then(early.resolve)
      return early.promise
    }
    if (index === this._index && this._pending) {
      this._recheck = true
      return this._pending.promise
    }
    // In a scroll story the step comes to the line as well, or the scroll
    // would put the scene the page shows back on the next frame.
    if (this._driver && trigger !== 'scroll' && trigger !== 'options') this._driver.route(index)

    const silent = index === this._index
    const previous = this._index
    this._index = index
    const pending = this._arm({ trigger, transition, silent, cut: transition === 'jump' })
    // Announced last, once this request is the one in force: a listener that
    // asks for another scene then replaces it, as any later request would,
    // and this one answers false.
    if (!silent) this._emitChange(previous, trigger)
    return pending.promise
  }

  /**
   * Make `request` the one in force: the one it replaces answers false, the
   * apply in flight is retired, and a new apply is scheduled.
   */
  private _arm(request: Request): Deferred {
    this._pending?.resolve(false)
    const pending = deferred()
    this._pending = pending
    this._recheck = false
    this._request = request
    this._interrupted = this._applying
    this._supersede()
    this._schedule()
    return pending
  }

  /**
   * Land the opening scene, as a cut. Called once the map has drawn.
   *
   * @internal
   */
  start(open?: { index: number; trigger: SceneTrigger; force?: boolean }): void {
    if (this._destroyed) return
    if (this._started) {
      this.reassert()
      return
    }
    this._started = true
    let trigger: SceneTrigger = 'start'
    // The page's own choice of opening scene (a deep link, or where a scroll
    // story's page already is). A goTo made before the render is a choice in
    // code and keeps its scene, unless the page's scroll has to win.
    if (open && this._state(open.index) && (open.force || !this._early)) {
      if (open.index !== this._index) this._early?.resolve(false)
      this._index = open.index
      trigger = open.trigger
    }
    this._early = null
    this._pending = this._start
    this._request = { trigger, silent: false, cut: true }
    this._schedule()
    this._emitChange(null, trigger)
  }

  /**
   * Put the current scene back as a cut, after the options changed under it.
   * A change already on its way is redone as a cut too, and keeps its promise.
   *
   * @internal
   */
  reassert(): void {
    if (this._destroyed || !this._started) return
    if (this._pending) {
      this._request = { ...this._request, cut: true }
    } else {
      this._pending = deferred()
      this._request = { trigger: 'options', silent: true, cut: true }
    }
    this._supersede()
    this._schedule()
  }

  /**
   * Take a new resolution of the options. The reader stays on the same scene
   * if its id is still there; otherwise on the nearest index, announced as a
   * change made by the options.
   *
   * @internal
   */
  configure(resolution: StoryResolution): void {
    const target = this._state(this._index)
    const landed = this._state(this._landed)
    this._resolution = resolution
    const find = (id: string | undefined) =>
      id === undefined ? -1 : resolution.states.findIndex((s) => s.id === id)
    this._landed = find(landed?.id)
    if (!resolution.states.length) return
    const kept = find(target?.id)
    if (kept >= 0) {
      this._index = kept
      return
    }
    const clamped = Math.min(this._index, resolution.states.length - 1)
    const previous = this._index
    this._index = clamped
    if (!this._started) {
      // A goTo before the render asked for a scene that is gone: the render
      // opens on another, so that goTo did not land.
      this._early?.resolve(false)
      this._early = null
      return
    }
    // The target is gone from the story: the scene now at its place, or the
    // last one, takes over, as a change the options made. In force before it
    // is announced, as in `request`.
    this._arm({ trigger: 'options', silent: false, cut: true })
    this._emitChange(previous, 'options', target?.id ?? null)
  }

  /**
   * Whether the current scene frames something and the reader has left it
   * where it landed, so a resize should frame it again.
   *
   * @internal
   */
  holdsFit(): boolean {
    const state = this._state(this._index)
    return !!state?.view && 'fit' in state.view && this.settled
  }

  /**
   * Frame the current scene's view again, at once, after the plot was resized.
   *
   * @internal
   */
  refit(): void {
    const state = this._state(this._index)
    if (!state || this._pending) return
    void this._host.moveCamera(state, 'jump', undefined, undefined)
    this._snapshot = this._host.snapshot()
  }

  /** Tear down: every pending promise resolves false, and nothing touches the map again. @internal */
  destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    this._token++
    this._clearDwell()
    this._driver = null
    this._playing = false
    this._wanted = false
    this._pending?.resolve(false)
    this._pending = null
    this._start.resolve(false)
  }

  /**
   * Retire the apply in flight now, not when the next one starts on its
   * microtask: in between, a continuation it was awaiting can wake, and it
   * must find itself stale rather than land a scene that is no longer the
   * target.
   */
  private _supersede(): void {
    this._token++
  }

  private _schedule(): void {
    if (this._flushQueued) return
    this._flushQueued = true
    queueMicrotask(() => {
      this._flushQueued = false
      void this._flush()
    })
  }

  private async _flush(): Promise<void> {
    if (this._destroyed) return
    const token = ++this._token
    const alive = () => token === this._token && !this._destroyed && !this._host.destroyed
    const index = this._index
    const state = this._state(index)
    const request = this._request
    const pending = this._pending
    if (!state) return
    this._clearDwell()

    const motion = this._motionFor(state, request)
    this._applying = true
    let exact = false
    let levelChanged = false
    try {
      const result = await this._apply(state, motion, request, alive)
      exact = result.exact
      levelChanged = result.levelChanged
    } catch (error) {
      if (!alive()) return
      console.error('ApexMaps: a story scene could not be applied', error)
    }
    if (!alive()) return
    // Asked for again while on its way: once more, from where the map is now,
    // if it no longer matches. Once per request, so a scene the map cannot
    // fully reach (a trail that declines) does not go round forever.
    if (this._recheck) {
      this._recheck = false
      if (!this._matches(state)) {
        this._schedule()
        return
      }
    }

    this._applying = false
    this._interrupted = false
    this._pending = null
    this._landed = index
    this._exact = exact
    this._snapshot = this._host.snapshot()
    if (!request.silent) {
      this._host.emit('sceneChangeEnd', { ...this._payload(index, request.trigger), exact })
      // A listener may already have moved on, or torn the map down: the
      // reader then hears the scene that lands next, not this one.
      const movedOn = this._pending !== null || this._destroyed
      // Nothing is announced in a scroll story, whatever asked: every change
      // brings a step to the line, and that step is what the reader is reading.
      const scrolled = this._driver !== null
      if (!movedOn && !scrolled && ANNOUNCED.has(request.trigger)) {
        this._announce(state, levelChanged)
      }
    }
    pending?.resolve(true)
    if (this._playing) this._armDwell()
  }

  private _motionFor(state: SceneState, request: Request): StoryMotion {
    if (request.cut || CUT_TRIGGERS.has(request.trigger)) return 'cut'
    if ((request.transition ?? state.transition) === 'jump') return 'cut'
    if (this._host.motionOff()) return 'cut'
    // Skipping scenes, or cutting a change short, is not the moment for a long
    // flight: the reader has already moved on twice.
    if (this._interrupted || this._landed < 0 || Math.abs(state.index - this._landed) > 1) {
      return 'brisk'
    }
    return 'full'
  }

  // --- the sequencer --------------------------------------------------------

  private async _apply(
    state: SceneState,
    motion: StoryMotion,
    request: Request,
    alive: () => boolean,
  ): Promise<{ exact: boolean; levelChanged: boolean }> {
    const host = this._host
    const stale = { exact: false, levelChanged: false }

    // Phase 0: nothing stale may still be moving the map.
    const joined = host.quiesce(state)
    if (joined) {
      await joined
      if (!alive()) return stale
    }

    // Phase 1: the level. The layout first, since it is a representation of
    // the top level and setting it climbs there; then the trail down.
    let live = host.live()
    // Layouts by value: the options merge copies an object layout on every
    // update, so the one the config holds is never the scene's own object.
    const layoutChanged = !host.sameLayout(live.layout, state.effectiveLayout)
    const levelChanged = layoutChanged || !sameKeys(live.drillPath, state.drillPath)
    // Laid over the config before the level changes, so the level arrives
    // drawn in the scene's series rather than redrawn into them afterwards.
    if (levelChanged && live.seriesOverlay !== state.series) host.setSeries(state.series, false)
    if (layoutChanged || !host.sameLayout(live.layoutMarker, state.layout)) {
      await host.setLayout(state.layout, motion === 'full' ? 'full' : 'cut')
      if (!alive()) return stale
    }
    if (!sameKeys(host.live().drillPath, state.drillPath)) {
      await host.drillToPath(state.drillPath, motion === 'cut' ? 'cut' : 'full', alive)
      if (!alive()) return stale
    }

    // Phase 2: what is drawn on the level. A level change that was cut short
    // can leave the scene series laid over the config but not drawn.
    live = host.live()
    if (live.seriesDrawn !== state.series || live.seriesOverlay !== state.series) {
      host.setSeries(state.series, true)
    }
    if (!sameKeys(host.live().selection, state.selection)) host.setSelection(state.selection)
    host.setAnnotations(this._filterFor(state), motion !== 'cut')
    host.setSceneText(this._sceneText(state), state.description)

    // Phase 3: the camera, worked out now against the level on screen.
    const plan = host.planCamera(state)
    if (!plan || plan.matches) return { exact: true, levelChanged }
    let transition: ViewTransition = request.transition ?? state.transition
    let duration = state.duration
    if (motion === 'cut' || (plan.turns && host.cheapTurns())) transition = 'jump'
    else if (motion === 'brisk') {
      transition = 'ease'
      duration = Math.min(duration ?? 400, 400)
    }
    const landed = await host.moveCamera(state, transition, duration, state.ease)
    if (!alive()) return stale
    // The plot was resized during the move, so what it landed on was measured
    // for the old size. Framed again at once, as a resize after landing would.
    if (landed && state.view && 'fit' in state.view) {
      const [w, h] = host.plotSize()
      if (w !== plan.size[0] || h !== plan.size[1]) {
        await host.moveCamera(state, 'jump', undefined, undefined)
      }
    }
    return { exact: landed, levelChanged }
  }

  /** Whether the live map shows `state`, with nothing on its way to change that. */
  private _matches(state: SceneState): boolean {
    const host = this._host
    if (host.busy()) return false
    const live = host.live()
    return (
      host.sameLayout(live.layout, state.effectiveLayout) &&
      sameKeys(live.drillPath, state.drillPath) &&
      sameKeys(live.selection, state.selection) &&
      live.seriesDrawn === state.series &&
      (host.planCamera(state)?.matches ?? true)
    )
  }

  /** The filter that shows `state`'s own annotations, or null when the story owns none. */
  private _filterFor(state: SceneState): AnnotationFilter | null {
    const owned = this._resolution.owned
    if (!owned.size) return null
    return { owned, visible: new Set(state.annotations) }
  }

  /** `Scene 2 of 7: India`, as the locale words it. */
  private _sceneText(state: SceneState): string {
    const text = this._host.text()
    const values = { index: state.index + 1, count: this.count, label: state.label ?? '' }
    return fillTemplate(state.label ? text.sceneLabelled : text.scene, values)
  }

  private _announce(state: SceneState, levelChanged: boolean): void {
    let message = this._sceneText(state)
    if (levelChanged) message += `. ${this._host.levelAnnouncement()}`
    this._host.announce(message)
  }

  // --- playback -------------------------------------------------------------

  private _armDwell(): void {
    this._clearDwell()
    if (!this._playing || this._pending || this._destroyed) return
    const state = this._state(this._index)
    const dwell = state?.dwell ?? this._resolution.dwell
    this._dwellTimer = setTimeout(() => {
      this._dwellTimer = null
      if (!this._playing || this._destroyed) return
      const next = this._index + 1
      if (next < this.count) void this.request(next, 'autoplay')
      else if (this._resolution.loop) void this.request(0, 'autoplay')
      else this._stopPlaying('end')
    }, dwell)
  }

  private _clearDwell(): void {
    if (this._dwellTimer !== null) clearTimeout(this._dwellTimer)
    this._dwellTimer = null
  }

  private _stopPlaying(reason: PlaybackReason): void {
    this._wanted = false
    this._updatePlayback(reason)
  }

  /** Run or stop the dwell clock to match what is wanted and what holds it. */
  private _updatePlayback(reason: PlaybackReason): void {
    const playing = this._wanted && !this._holds.size && !this._destroyed
    if (playing === this._playing) return
    this._playing = playing
    this._host.emit('autoplayChange', { playing, reason, instance: this._host.instance })
    // A listener may have changed it again; the latest call has done the work.
    if (this._playing !== playing) return
    if (!playing) {
      this._clearDwell()
      return
    }
    const restart = this._restart
    this._restart = false
    if (restart && this._index === this.count - 1 && !this._pending)
      void this.request(0, 'autoplay')
    else this._armDwell()
  }

  // --- helpers --------------------------------------------------------------

  private _state(index: number): SceneState | undefined {
    return this._resolution.states[index]
  }

  private _indexOf(scene: string | number): number {
    if (typeof scene === 'number') {
      return Number.isInteger(scene) && scene >= 0 && scene < this.count ? scene : -1
    }
    return this._resolution.states.findIndex((s) => s.id === scene)
  }

  private _payload(index: number, trigger: SceneTrigger) {
    const state = this._state(index)
    return {
      id: state?.id ?? '',
      index,
      label: state?.label,
      trigger,
      instance: this._host.instance,
    }
  }

  private _emitChange(
    previous: number | null,
    trigger: SceneTrigger,
    previousId = previous === null ? null : (this._state(previous)?.id ?? null),
  ): void {
    this._host.emit('sceneChange', {
      ...this._payload(this._index, trigger),
      previousId,
      previousIndex: previous,
    })
  }
}
