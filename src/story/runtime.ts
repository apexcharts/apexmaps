/**
 * The story module's runtime on one map: the controller (`map.story`), the
 * resolution of the `story` option it runs on, and the drivers around it (the
 * scroll driver, playback, the deep link and the controls).
 *
 * The core reaches it only through `StoryRuntime`, and it reaches the map only
 * through `StoryMapHost`; the engine inside it talks to the map through the
 * `StoryHost` the map host builds. So this file, like the rest of the module,
 * loads nothing from the core at runtime.
 *
 * @module story/runtime
 */
import type { ApexMapsEventMap, ApexMapsEventName, SceneTrigger } from '../types'
import type { StoryMapHost, StoryMark, StoryRuntime } from '../modules/hosts'
import { Story } from './Story'
import { resolveStory } from './resolve'
import type { StoryResolution } from './resolve'
import { ScrollDriver } from './ScrollDriver'
import { Autoplay } from './Autoplay'
import { DeepLink } from './DeepLink'
import { StoryControls } from './StoryControls'
import type { StoryControlsState } from './StoryControls'
import { hasScenes, layoutKind } from './util'

/** What the story resolver is told about a map with no story, which it never reads. */
const NO_STORY_BASE = {
  layout: null,
  annotationIds: new Set<string>(),
  generatedIds: new Set<string>(),
  drilldown: false,
  layoutAvailable: () => false,
}

/**
 * What drives a story besides `map.story`, built from its resolved options.
 * `key` is those options as JSON, so the set is only rebuilt when they change.
 */
interface StoryDriverSet {
  key: string
  /** The resolution the steps were last bound against. */
  resolution: StoryResolution
  scroll: ScrollDriver | null
  autoplay: Autoplay | null
  deepLink: DeepLink | null
  controls: StoryControls | null
  /** What the drivers found wrong on the page, kept across the resets of `warnings`. */
  warnings: string[]
}

/** The opening scene the page chose, or null to open where the story says. */
type Opening = { index: number; trigger: SceneTrigger; force: boolean } | null

/** `StoryModule.attach`: the story runtime for one map. */
export function attachStory(host: StoryMapHost): StoryRuntime {
  return new StoryRuntimeImpl(host)
}

class StoryRuntimeImpl implements StoryRuntime {
  /**
   * The story controller, or null when the options configure no scenes. Built
   * with the map when the module is there at construction, so a `goTo` before
   * the first render picks the scene that render opens on.
   */
  story: Story | null = null
  /** The last resolution of the `story` option, and what it was resolved from. */
  private _cache: { key: string; resolution: StoryResolution } | null = null
  /** The story's scroll driver, playback rules, deep link and controls. */
  private _drivers: StoryDriverSet | null = null
  /** Whether the URL has been read for the opening scene: once per map, at its first render. */
  private _deepLinkRead = false
  private readonly _host: StoryMapHost

  constructor(host: StoryMapHost) {
    this._host = host
  }

  create(): void {
    const resolution = this.resolution()
    if (resolution.states.length) this.story = this._newStory(resolution)
  }

  /** Build, reconfigure or drop the story controller to match the options. */
  configure(): void {
    const resolution = this.resolution()
    if (!resolution.states.length) {
      if (this.story) this._remove()
      return
    }
    if (this.story) this.story.configure(resolution)
    else this.story = this._newStory(resolution)
    // Installed even when empty: it is how `toSpec` tells that the level on
    // screen is a scene's doing.
    this._host.claimOverlay()
  }

  start(): void {
    const open = this._attachDrivers()
    this.story?.start(open ?? undefined)
  }

  mark(): StoryMark {
    return {
      onScene: this.story?.settled ?? false,
      holdsFit: this.story?.holdsFit() ?? false,
      resolution: this._cache?.resolution,
    }
  }

  /**
   * Bring the story in line with options that have just landed.
   *
   * The scene state lives in the overlay and the annotation filter, so it
   * survives the update by itself. The scene is put back, as a cut, only when
   * something could have moved the map off it: the story itself changed, the
   * map changed (which resets the drill and the camera), a change was on its
   * way, or the reader was still on the scene as it landed. A reader who had
   * panned away keeps their view: the story never snaps back on its own.
   */
  sync(mark: StoryMark, reassert: boolean): void {
    const before = mark.resolution
    const resolution = this.resolution()
    if (!resolution.states.length) {
      if (this.story) this._remove()
      return
    }
    const story = this.story
    if (!story) {
      // A story added through the options, or a module picked up by this
      // update, opens as one added at render does.
      this.configure()
      this.start()
      return
    }
    if (resolution !== before) story.configure(resolution)
    if (resolution !== before || reassert || story.changing) story.reassert()
    // New drivers, or the same ones retitled for a new locale. A scroll driver
    // that has just arrived reads the scene the page is on, which wins.
    const open = this._attachDrivers()
    if (open && this._drivers?.scroll && open.index !== story.index) {
      void story.request(open.index, 'scroll')
    }
  }

  resized(mark: StoryMark): void {
    // A `responsive` rule can swap the scenes for a shorter list at this width.
    if (this.resolution() !== mark.resolution) this.sync(mark, false)
    // A scene framing a feature, left where it landed, is framed again for the
    // new size rather than kept at a scale chosen for the old one.
    else if (mark.holdsFit) this.story?.refit()
  }

  scrolls(): boolean {
    return this.resolution().drivers.scroll !== null
  }

  /**
   * PageDown and PageUp step a story on, and back.
   *
   * Only in a story the reader steps through: in a scroll story the page owns
   * those keys, and taking them would stop the reader scrolling the narrative.
   * Only with focus on the map surface or the story's controls, the same test
   * the zoom keys use, so a PageDown in a host's own input inside the
   * container scrolls that input. There is no key on the document: two maps on
   * one page must never both answer it. At an end of a story that does not
   * loop there is nowhere to go, and the key is left to the page.
   *
   * @returns Whether the key was consumed.
   */
  key(event: KeyboardEvent): boolean {
    const story = this.story
    if (!story || this.scrolls()) return false
    if (event.key !== 'PageDown' && event.key !== 'PageUp') return false
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
    const target = event.target as Element | null
    const onSurface =
      (target !== null && target === this._host.surface()) ||
      (target !== null && target === this._host.plot()) ||
      (target instanceof Element && target.closest('.apexmaps-story') !== null)
    if (!onSurface) return false
    const step = event.key === 'PageDown' ? 1 : -1
    let index = story.index + step
    if (index < 0 || index >= story.count) {
      if (!story.loop) return false
      index = (index + story.count) % story.count
    }
    event.preventDefault()
    event.stopPropagation()
    void story.request(index, 'keyboard')
    return true
  }

  /** Draw the controls for the target scene, in the locale's words. */
  relabel(): void {
    const controls = this._drivers?.controls
    const story = this.story
    if (!controls || !story) return
    controls.labels = this._host.text()
    controls.render(controlsState(story))
  }

  warnings(): readonly string[] {
    const drivers = this._drivers?.warnings ?? []
    const own = this.resolution().warnings
    return drivers.length ? [...own, ...drivers] : own
  }

  opening(): Promise<boolean> | null {
    return this.story?.opening ?? null
  }

  deepLinkParam(): string | null {
    return this._drivers?.deepLink?.param ?? null
  }

  /**
   * The `story` option resolved into one complete state per scene, memoised on
   * everything that goes into it. A JSON comparison, as for `interaction`:
   * the framework bindings hand over a fresh options tree on every render, so
   * identity would resolve the story afresh each time.
   */
  resolution(): StoryResolution {
    const base = this._host.baseConfig()
    const story = base.story
    if (!hasScenes(story) && (story == null || Object.keys(story).length <= 1)) {
      if (this._cache?.key !== '') {
        this._cache = { key: '', resolution: resolveStory(null, NO_STORY_BASE) }
      }
      return this._cache.resolution
    }
    // The map the page named, not the level a drill has rewritten `geo.map` to.
    const top = this._host.topMap()
    const annotationIds = new Set<string>()
    const generatedIds = new Set<string>()
    const collect = (list: readonly { id?: string }[] | undefined, prefix: string) =>
      (list ?? []).forEach((a, i) =>
        a?.id ? annotationIds.add(a.id) : generatedIds.add(`${prefix}-${i}`),
      )
    collect(base.annotations?.points, 'point')
    collect(base.annotations?.features, 'feature')
    collect(base.annotations?.areas, 'area')
    const drilldown = (base.series ?? []).some((s) => 'drilldown' in s && !!s.drilldown)
    const layout = base.geo?.layout ?? null
    const topId = typeof top === 'string' ? top : null

    let key: string
    try {
      key = JSON.stringify([story, layout, [...annotationIds], [...generatedIds], drilldown, topId])
    } catch {
      // Unserialisable (a cycle): resolved afresh every time rather than never.
      key = `#${Math.random()}`
    }
    if (this._cache?.key === key) return this._cache.resolution
    const resolution = resolveStory(story, {
      layout,
      annotationIds,
      generatedIds,
      drilldown,
      layoutAvailable: (name) => topId !== null && this._host.layoutAvailable(topId, name),
    })
    this._cache = { key, resolution }
    return resolution
  }

  active(): boolean {
    return this.resolution().states.length > 0
  }

  sceneLayouts(): boolean {
    return this.resolution().states.some((s) => layoutKind(s.effectiveLayout) !== null)
  }

  destroy(): void {
    this._detachDrivers()
    this.story?.destroy()
    this.story = null
  }

  private _newStory(resolution: StoryResolution): Story {
    return new Story(
      this._host.engine((event, payload) => this._onEvent(event, payload)),
      resolution,
    )
  }

  /**
   * Take a removed story's state off the map: its drivers and controller go
   * here, and the host takes its series, layout, annotation filter and scene
   * text off, so the map draws its options again. The camera, the drill and
   * the selection stay where they are, since they are live state the page may
   * want to keep.
   */
  private _remove(): void {
    this._detachDrivers()
    const story = this.story
    this.story = null
    story?.destroy()
    void this._host.clearScenes()
  }

  /**
   * Build the story's drivers from its resolved options: the scroll driver,
   * the playback rules, the deep link and the controls. Rebuilt only when
   * those options change; otherwise the controls are retitled and resynced.
   *
   * Attached only in the render tail, after the gestures, so a map destroyed
   * while its geometry loads never creates an observer.
   *
   * @returns The opening scene the page chose (a deep link, or where a scroll
   *   story's page already is), or null to open where the story says.
   */
  private _attachDrivers(): Opening {
    const story = this.story
    const host = this._host
    const plot = host.plot()
    if (!story || !plot || host.destroyed()) {
      this._detachDrivers()
      return null
    }
    const resolution = this.resolution()
    const { drivers } = resolution
    const key = JSON.stringify(drivers)
    const current = this._drivers
    if (current?.key === key) {
      // The scenes may have changed under the same drivers: the steps are
      // bound to scenes again, and the controls redrawn for them.
      if (current.resolution !== resolution) current.scroll?.refresh()
      current.resolution = resolution
      this.relabel()
      return null
    }
    const hadAutoplay = !!current?.autoplay
    this._detachDrivers()
    const set: StoryDriverSet = {
      key,
      resolution,
      scroll: null,
      autoplay: null,
      deepLink: null,
      controls: null,
      warnings: [],
    }
    this._drivers = set
    const warn = (message: string) => {
      if (set.warnings.includes(message) || this._drivers !== set) return
      set.warnings.push(message)
      host.report(message)
    }
    let open: Opening = null

    let linked = -1
    if (drivers.deepLink) {
      const param = drivers.deepLink
      set.deepLink = new DeepLink(param)
      if (host.deepLinkTaken(param)) {
        warn(
          `story.deepLink "${param}" is also the parameter of another map on this page, so the two write over each other's scene. Give each its own name.`,
        )
      }
      // Once per map, at its first render: after that the URL follows the
      // story, and reading it again would only read back what was written.
      const id = this._deepLinkRead ? null : set.deepLink.read()
      this._deepLinkRead = true
      if (id !== null) {
        linked = story.ids.indexOf(id)
        if (linked < 0) {
          warn(
            `the link asks for story scene "${id}", which this story does not have, so it opens where it would have anyway.`,
          )
        }
      }
    }

    if (drivers.scroll) {
      const scroll = new ScrollDriver(
        {
          element: host.element,
          ids: () => story.ids,
          initial: () => story.initial,
          request: (index) => void story.request(index, 'scroll'),
          warn,
          reducedMotion: () => host.reducedMotion(),
        },
        drivers.scroll,
      )
      set.scroll = scroll
      const shown = scroll.attach()
      // In a scroll story the page's position is the truth. A deep link moves
      // it only from the very top: a page that opens scrolled is a reload that
      // put the reader back where they were, and that is where they are.
      if (linked >= 0 && scroll.atStart() && scroll.jump(linked)) {
        open = { index: linked, trigger: 'deepLink', force: true }
      } else open = { index: shown, trigger: 'start', force: true }
      story.drive(scroll)
      scroll.setCurrent(open.index)
    } else if (linked >= 0) {
      open = { index: linked, trigger: 'deepLink', force: false }
    }

    if (drivers.controls.show) {
      set.controls = new StoryControls({
        container: plot,
        options: drivers.controls,
        labels: host.text(),
        dom: host.kit,
        onGo: (index) => void story.request(index, 'controls'),
        onPlay: (play) => story.setPlaying(play, 'controls'),
      })
    }

    if (drivers.autoplay) {
      set.autoplay = new Autoplay({
        element: host.element,
        hold: (name, on, reason) => story.hold(name, on, reason),
        stop: (reason) => story.setPlaying(false, reason),
      })
      set.autoplay.attach()
      // Once the opening scene has landed, so its dwell is reading time. Not on
      // its own under reduced motion: content that moves by itself is motion,
      // and the play button is there for a reader who wants it.
      void story.opening.then(() => {
        if (this.story !== story || this._drivers !== set || host.destroyed()) return
        if (!host.reducedMotion()) story.setPlaying(true, 'start')
      })
    } else if (hadAutoplay) {
      story.setPlaying(false, 'api')
      story.clearHolds()
    }

    this.relabel()
    return open
  }

  /** Take the story's drivers down: every listener, observer and timer goes. */
  private _detachDrivers(): void {
    const set = this._drivers
    if (!set) return
    this._drivers = null
    set.scroll?.destroy()
    set.autoplay?.destroy()
    set.deepLink?.destroy()
    set.controls?.destroy()
    this.story?.drive(null)
  }

  /**
   * Keep the drivers in step with the story, before the page hears of it: the
   * controls and the current step follow the target, and the URL follows the
   * scene once it has landed.
   */
  private _onEvent<K extends ApexMapsEventName>(event: K, payload: ApexMapsEventMap[K]): void {
    const set = this._drivers
    const story = this.story
    if (!set || !story) return
    if (event === 'sceneChange' || event === 'autoplayChange') {
      set.controls?.sync(controlsState(story))
      if (event === 'sceneChange') set.scroll?.setCurrent(story.index)
    } else if (event === 'sceneChangeEnd' && set.deepLink) {
      const { index, id } = payload as ApexMapsEventMap['sceneChangeEnd']
      set.deepLink.write(index === story.initial ? null : id)
    }
  }
}

function controlsState(story: Story): StoryControlsState {
  return {
    index: story.index,
    count: story.count,
    names: Array.from({ length: story.count }, (_, i) => story.sceneName(i)),
    loop: story.loop,
    playing: story.wantsToPlay,
  }
}
