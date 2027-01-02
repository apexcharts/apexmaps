/**
 * Story scenes, resolved into complete map states.
 *
 * A scene only says what changes, and a field it leaves out keeps the previous
 * scene's value. Resolving scene n folds every scene up to n over the options,
 * so each state is complete on its own: the map lands on the same thing whether
 * the reader stepped there one scene at a time, jumped from the far end, or
 * arrived from a link. That is what lets the engine diff against the live map
 * rather than against the scene before, and it is why this module is pure: no
 * DOM, no map, nothing but the options and a few facts about them.
 *
 * Cameras are not resolved here. A fit depends on geometry that may not be
 * loaded yet (a drilled level) and on the size of the plot, so views stay
 * declarative until the moment they are applied.
 *
 * Every problem is a warning rather than an exception: a story is authored
 * content, and one bad scene should cost that scene, not the map.
 *
 * @module story/resolve
 */

import { EASINGS } from '../utils/easing'
import { layoutKind } from '../core/Layout'
import type {
  EasingName,
  GeoOptions,
  Series,
  StoryControlsPosition,
  StoryScene,
  ViewTarget,
  ViewTransition,
} from '../types'

/** A layout as `geo.layout` takes it: a name, or an options object such as `{ type: 'dorling' }`. */
export type DrawnLayout = NonNullable<GeoOptions['layout']>

/** What a scene's `layout` accepts, other than `null`. */
export type SceneLayout = DrawnLayout | 'none'

/** Where a step becomes current: a fraction of the scroller's height, or pixels from its top. */
export type StepLine = { fraction: number } | { px: number }

/** The scroll driver's options, checked and with their defaults in. */
export interface StoryScrollDriver {
  steps: string
  line: StepLine
  /** `'auto'`, `'page'` or a selector. */
  container: string
}

/** The story's controls, checked and with their defaults in. */
export interface StoryControlsDriver {
  show: boolean
  position: StoryControlsPosition
  indicator: 'dots' | 'counter' | 'none'
  play: boolean
}

/**
 * What drives the story besides `map.story`, resolved from the options. Plain
 * data, so two resolutions compare as JSON and the drivers are only rebuilt
 * when this changes.
 */
export interface StoryDrivers {
  /** Null unless the page's scroll drives the story. */
  scroll: StoryScrollDriver | null
  controls: StoryControlsDriver
  /** Whether playback starts on its own once the opening scene lands. */
  autoplay: boolean
  /** The URL parameter that follows the story, or null. */
  deepLink: string | null
}

/**
 * One scene, folded over every scene before it into a complete state.
 *
 * @internal Never serialised: the scenes are the spec.
 */
export interface SceneState {
  index: number
  id: string
  label?: string
  description?: string
  /** The scene's own word: null follows `geo.layout`, `'none'` forces real boundaries. */
  layout: SceneLayout | null
  /**
   * What that comes to against the options: the layout drawn, or null for real
   * boundaries. May be an options object, so compare it with `sameLayout`,
   * never `===`.
   */
  effectiveLayout: DrawnLayout | null
  drillPath: readonly string[]
  /**
   * Layout kind and trail in one string, so two levels compare as strings. By
   * kind: a Dorling layout with a new gap is the same level, drawn again.
   */
  levelKey: string
  /** Null is the level's opening view and rotation. */
  view: ViewTarget | null
  /** Null draws the configured series. */
  series: readonly Series[] | null
  /** The scene whose `series` applies, or -1 for the configured ones. */
  seriesFrom: number
  /** Sorted. */
  selection: readonly string[]
  /** The story-owned annotations shown, sorted. */
  annotations: readonly string[]
  transition: ViewTransition
  duration?: number
  ease?: EasingName
  dwell?: number
  /** The scene as the options wrote it. */
  scene: Readonly<StoryScene>
}

/** What the resolver needs to know about the options beyond the story. */
export interface StoryBase {
  /** `geo.layout` as the options resolve it. */
  layout: DrawnLayout | null
  /** Annotation ids the options set themselves. */
  annotationIds: ReadonlySet<string>
  /** Ids generated for annotations that set none (`point-0` and the like). */
  generatedIds: ReadonlySet<string>
  /** Whether a configured series declares a drilldown. */
  drilldown: boolean
  /** Whether the top map can be drawn in this layout. */
  layoutAvailable: (layout: DrawnLayout) => boolean
}

export interface StoryResolution {
  states: SceneState[]
  warnings: string[]
  /** Every annotation id a scene names: the ones the story decides. */
  owned: ReadonlySet<string>
  /** The scene to open on. */
  initial: number
  loop: boolean
  /** How long a playing scene holds, when it sets no `dwell` of its own. */
  dwell: number
  drivers: StoryDrivers
}

/** The keys a scene may carry. The schema is closed, so a typo is caught rather than ignored. */
const SCENE_KEYS = new Set([
  'id',
  'label',
  'description',
  'view',
  'drillPath',
  'layout',
  'series',
  'selection',
  'annotations',
  'transition',
  'duration',
  'ease',
  'dwell',
])

/** Names a scene may one day take, which say so rather than reading as typos. */
const NOT_BUILT = new Set(['time', 'progress', 'morph', 'capture', 'scrub', 'presentation'])

/** The likely slips, each with the key that was meant. */
const MEANT: Record<string, string> = {
  select: 'selection',
  selected: 'selection',
  highlight: 'selection',
  drill: 'drillPath',
  drilldown: 'drillPath',
  camera: 'view',
  title: 'label',
  interval: 'dwell',
  delay: 'dwell',
}

const STORY_KEYS = new Set([
  'scenes',
  'initial',
  'controls',
  'deepLink',
  'transition',
  'duration',
  'ease',
  'scroll',
  'autoplay',
  'loop',
])

const TRANSITIONS: readonly string[] = ['fly', 'ease', 'jump']

/** The default hold for a playing scene: long enough to read a label and its callout after the move. */
export const DEFAULT_DWELL = 6000

/** Past this many scenes a row of dots is too long to aim at, and a counter takes over. */
const MAX_DOTS = 12

const POSITIONS: readonly string[] = [
  'top',
  'bottom',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]
const INDICATORS: readonly string[] = ['dots', 'counter', 'none']

const NO_DRIVERS: StoryDrivers = {
  scroll: null,
  controls: { show: false, position: 'bottom', indicator: 'none', play: false },
  autoplay: false,
  deepLink: null,
}

/**
 * Read `scroll.line`. A fraction of the scroller's height from its top, or a
 * pixel offset written `'120px'`; anything else is reported and falls back to
 * the middle, which is where a reader's eye rests.
 */
export function parseLine(value: unknown): { line: StepLine; problem: string | null } {
  const middle = { fraction: 0.5 }
  if (value === undefined) return { line: middle, problem: null }
  if (isFiniteNumber(value) && value >= 0 && value <= 1) {
    return { line: { fraction: value }, problem: null }
  }
  const px = typeof value === 'string' ? /^\s*(\d+(?:\.\d+)?)px\s*$/.exec(value) : null
  if (px) return { line: { px: Number(px[1]) }, problem: null }
  return {
    line: middle,
    problem: `story.scroll.line ${JSON.stringify(value)} is neither a fraction from 0 to 1 nor a length like '120px', so the line sits at the middle.`,
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((k) => typeof k === 'string')
const isAngles = (v: unknown): boolean =>
  Array.isArray(v) && (v.length === 2 || v.length === 3) && v.every(isFiniteNumber)
const quote = (s: string) => JSON.stringify(s)

/**
 * Why a view cannot be used as written, or null when it can. A view has to be
 * absolute, so the shapes that would depend on where the map already is (a
 * bare zoom) are refused along with the malformed ones.
 */
export function viewProblem(view: unknown): string | null {
  if (!isObject(view)) return 'is not an object'
  const { fit, center, rotate, zoom } = view
  if (fit !== undefined && center !== undefined) return 'sets both fit and center'
  if (fit !== undefined) {
    if (fit === 'data' || fit === 'world') return null
    if (!Array.isArray(fit))
      return `has fit ${JSON.stringify(fit)}, which is not 'data', 'world', a box or keys`
    if (!fit.length) return 'has an empty fit list'
    if (fit.every((k) => typeof k === 'string')) return null
    if (fit.length === 4 && fit.every(isFiniteNumber)) return null
    return `has fit ${JSON.stringify(fit)}, which is neither a [west, south, east, north] box nor a list of keys`
  }
  if (center !== undefined) {
    if (!Array.isArray(center) || center.length !== 2 || !center.every(isFiniteNumber)) {
      return `has center ${JSON.stringify(center)}, which is not [longitude, latitude]`
    }
  } else if (rotate === undefined) {
    return zoom !== undefined
      ? 'sets a zoom with nothing to zoom on, which would depend on where the map already is'
      : 'needs one of fit, center or rotate'
  }
  if (rotate !== undefined && !isAngles(rotate)) {
    return `has rotate ${JSON.stringify(rotate)}, which is not [lambda, phi] or [lambda, phi, gamma]`
  }
  if (zoom !== undefined && !(isFiniteNumber(zoom) && zoom > 0)) {
    return `has zoom ${JSON.stringify(zoom)}, which is not a positive number`
  }
  return null
}

/**
 * Resolve a `story` option into one complete state per scene.
 *
 * Folds `base, scene 0, ..., scene i`: a key that is present (`null` included)
 * replaces, and one that is absent inherits. `view` and `selection` start
 * afresh on a level the scene before was not on, because a zoom relative to
 * one level's fit means nothing under another's, and keys selected on one
 * level match nothing on the next.
 */
export function resolveStory(story: unknown, base: StoryBase): StoryResolution {
  const warnings: string[] = []
  const empty: StoryResolution = {
    states: [],
    warnings,
    owned: new Set(),
    initial: 0,
    loop: false,
    dwell: DEFAULT_DWELL,
    drivers: NO_DRIVERS,
  }
  if (story == null) return empty
  if (!isObject(story)) {
    warnings.push('story is not an object, so it is off.')
    return empty
  }

  for (const key of Object.keys(story)) {
    if (!STORY_KEYS.has(key) && story[key] !== undefined) {
      warnings.push(`story.${key} is not a story option, so it does nothing.`)
    }
  }

  const rawScenes = story.scenes
  if (rawScenes !== undefined && !Array.isArray(rawScenes)) {
    warnings.push('story.scenes is not a list, so the story is off.')
    return empty
  }
  if (!Array.isArray(rawScenes) || !rawScenes.length) {
    const others = Object.keys(story).filter((k) => k !== 'scenes' && story[k] !== undefined)
    if (others.length) warnings.push('story has no scenes, so it is off.')
    return empty
  }

  // Story-wide defaults for how a scene is arrived at.
  const defaultTransition = transitionOf(story.transition, 'story', warnings) ?? 'fly'
  const defaultDuration = durationOf(story.duration, 'story', warnings)
  const defaultEase = easeOf(story.ease, 'story', warnings)

  const scrollDriver = scrollOf(story.scroll, warnings)
  const scroll = scrollDriver !== null
  let loop = story.loop === true
  const autoplay = story.autoplay
  if (scroll && (loop || (autoplay != null && autoplay !== false))) {
    warnings.push(
      'story.autoplay and story.loop are ignored in a scroll story, where the page scroll leads.',
    )
    loop = false
  }
  let dwell = DEFAULT_DWELL
  if (isObject(autoplay) && autoplay.dwell !== undefined) {
    if (isFiniteNumber(autoplay.dwell) && autoplay.dwell > 0) dwell = autoplay.dwell
    else
      warnings.push(
        `story.autoplay.dwell ${JSON.stringify(autoplay.dwell)} is not a positive number of ms.`,
      )
  }
  const autoplayOn =
    !scroll &&
    autoplay != null &&
    autoplay !== false &&
    !(isObject(autoplay) && autoplay.enabled === false)
  const controls = controlsOf(story.controls, {
    scroll,
    autoplay: autoplayOn,
    count: rawScenes.length,
    warnings,
  })
  const deepLink = deepLinkOf(story.deepLink, warnings)
  const drivers: StoryDrivers = { scroll: scrollDriver, controls, autoplay: autoplayOn, deepLink }

  const drilldown =
    base.drilldown ||
    rawScenes.some(
      (s) =>
        isObject(s) &&
        Array.isArray(s.series) &&
        s.series.some((series) => isObject(series) && !!series.drilldown),
    )

  // Pass 1: ids, so annotations and `initial` can be checked against them.
  const seen = new Set<string>()
  const ids = rawScenes.map((scene, i) => {
    const own = isObject(scene) ? scene.id : undefined
    if (typeof own === 'string' && own) {
      if (seen.has(own)) {
        warnings.push(
          `story scene ${i} repeats the id ${quote(own)}, so goTo(${quote(own)}) reaches only the first scene with it.`,
        )
      }
      seen.add(own)
      return own
    }
    warnings.push(
      `story scene ${i} has no id, so it is called "scene-${i}". Give it one: ids are how links and goTo() find a scene.`,
    )
    return `scene-${i}`
  })

  // Every annotation id any scene names is the story's to show and hide.
  const owned = new Set<string>()
  for (const scene of rawScenes) {
    if (isObject(scene) && isStringArray(scene.annotations)) {
      for (const id of scene.annotations) owned.add(id)
    }
  }
  for (const id of owned) {
    if (base.annotationIds.has(id)) continue
    warnings.push(
      base.generatedIds.has(id)
        ? `story annotation ${quote(id)} only matches a generated id. Give the annotation an id of its own: generated ids move when annotations are added.`
        : `story annotation ${quote(id)} matches no annotation, so nothing shows for it.`,
    )
  }

  // Pass 2: the fold.
  const states: SceneState[] = []
  let layout: SceneLayout | null = null
  let drillPath: readonly string[] = []
  let view: ViewTarget | null = null
  let series: readonly Series[] | null = null
  let seriesFrom = -1
  let selection: readonly string[] = []
  let annotations: readonly string[] = []
  let levelKey = levelKeyOf(effectiveLayout(null, base.layout), [])

  rawScenes.forEach((raw, index) => {
    const id = ids[index]
    const where = `story scene ${quote(id)}`
    const scene = (isObject(raw) ? raw : {}) as Record<string, unknown>
    if (!isObject(raw))
      warnings.push(`story scene ${index} is not an object, so it changes nothing.`)

    for (const key of Object.keys(scene)) {
      if (SCENE_KEYS.has(key) || scene[key] === undefined) continue
      if (NOT_BUILT.has(key))
        warnings.push(`${where}: ${key} is not built yet, so it does nothing.`)
      else if (MEANT[key])
        warnings.push(`${where}: ${key} is not a scene key. Did you mean ${MEANT[key]}?`)
      else warnings.push(`${where}: ${key} is not a scene key, so it does nothing.`)
    }

    if ('layout' in scene && scene.layout !== undefined) {
      const next = scene.layout
      // A name, or an options object as `geo.layout` takes one.
      const kind =
        typeof next === 'string' || (isObject(next) && typeof next.type === 'string')
          ? layoutKind(next)
          : null
      if (next === null || next === 'none') layout = next
      else if (!kind) {
        warnings.push(
          `${where}: layout ${JSON.stringify(next)} is not a layout name or options, so it keeps the previous layout.`,
        )
      } else if (!base.layoutAvailable(next as DrawnLayout)) {
        warnings.push(
          `${where}: no ${quote(kind)} layout exists for this map, so it keeps the previous layout.`,
        )
      } else layout = next as SceneLayout
    }

    if ('drillPath' in scene && scene.drillPath !== undefined) {
      const next = scene.drillPath
      if (next === null) drillPath = []
      else if (!isStringArray(next)) {
        warnings.push(`${where}: drillPath is not a list of keys, so it keeps the previous trail.`)
      } else {
        if (next.length && !drilldown) {
          warnings.push(
            `${where}: drillPath is set, but no series declares a drilldown, so it stays at the top level.`,
          )
        }
        drillPath = next.slice()
      }
    }

    const nextLevel = levelKeyOf(effectiveLayout(layout, base.layout), drillPath)
    const levelChanged = nextLevel !== levelKey
    levelKey = nextLevel
    // A view or selection from another level is meaningless on this one.
    if (levelChanged) {
      view = null
      selection = []
    }

    if ('view' in scene && scene.view !== undefined) {
      const next = scene.view
      if (next === null) view = null
      else {
        const problem = viewProblem(next)
        if (problem) {
          warnings.push(
            `${where}: the view ${problem}, so the scene keeps the view it would have had.`,
          )
        } else {
          const v = next as Record<string, unknown>
          if (v.fit !== undefined && v.zoom !== undefined) {
            warnings.push(
              `${where}: zoom is ignored in a view with a fit, which decides its own zoom.`,
            )
          }
          if (v.fit === undefined && v.padding !== undefined) {
            warnings.push(`${where}: padding is ignored in a view without a fit.`)
          }
          view = next as ViewTarget
        }
      }
    }

    if ('series' in scene && scene.series !== undefined) {
      const next = scene.series
      if (next === null) {
        series = null
        seriesFrom = -1
      } else if (!Array.isArray(next) || !next.every(isObject)) {
        warnings.push(`${where}: series is not a list of series, so it keeps the previous series.`)
      } else {
        series = next as readonly Series[]
        seriesFrom = index
      }
    }

    if ('selection' in scene && scene.selection !== undefined) {
      const next = scene.selection
      if (next === null) selection = []
      else if (!isStringArray(next)) {
        warnings.push(
          `${where}: selection is not a list of keys, so it keeps the previous selection.`,
        )
      } else selection = [...new Set(next)].sort()
    }

    if ('annotations' in scene && scene.annotations !== undefined) {
      const next = scene.annotations
      if (next === null) annotations = []
      else if (!isStringArray(next)) {
        warnings.push(`${where}: annotations is not a list of ids, so it keeps the previous ones.`)
      } else annotations = [...new Set(next)].sort()
    }

    const label = textOf(scene.label, `${where}: label`, warnings)
    const description = textOf(scene.description, `${where}: description`, warnings)
    let sceneDwell: number | undefined
    if (scene.dwell !== undefined) {
      if (isFiniteNumber(scene.dwell) && scene.dwell > 0) sceneDwell = scene.dwell
      else
        warnings.push(
          `${where}: dwell ${JSON.stringify(scene.dwell)} is not a positive number of ms.`,
        )
    }

    states.push({
      index,
      id,
      label,
      description,
      layout,
      effectiveLayout: effectiveLayout(layout, base.layout),
      drillPath,
      levelKey,
      view,
      series,
      seriesFrom,
      selection,
      annotations,
      transition: transitionOf(scene.transition, where, warnings) ?? defaultTransition,
      duration: durationOf(scene.duration, where, warnings) ?? defaultDuration,
      ease: easeOf(scene.ease, where, warnings) ?? defaultEase,
      dwell: sceneDwell,
      scene: { ...(scene as unknown as StoryScene), id },
    })
  })

  let initial = 0
  const asked = story.initial
  if (asked !== undefined) {
    const at =
      typeof asked === 'string'
        ? ids.indexOf(asked)
        : Number.isInteger(asked) && (asked as number) >= 0 && (asked as number) < states.length
          ? (asked as number)
          : -1
    if (at < 0)
      warnings.push(
        `story.initial ${JSON.stringify(asked)} names no scene, so the story opens on the first.`,
      )
    else initial = at
  }

  return { states, warnings, owned, initial, loop, dwell, drivers }
}

/** `story.scroll` checked, or null when the page's scroll does not drive the story. */
function scrollOf(value: unknown, warnings: string[]): StoryScrollDriver | null {
  if (value === undefined || value === null || value === false) return null
  const options = typeof value === 'string' ? { steps: value } : value
  const steps = isObject(options) ? options.steps : undefined
  if (typeof steps !== 'string' || !steps.trim()) {
    warnings.push(
      'story.scroll needs a steps selector, such as ".step", so scrolling does not step the story.',
    )
    return null
  }
  const raw = options as Record<string, unknown>
  const { line, problem } = parseLine(raw.line)
  if (problem) warnings.push(problem)
  let container = 'auto'
  if (raw.container !== undefined) {
    if (typeof raw.container === 'string' && raw.container.trim()) container = raw.container.trim()
    else
      warnings.push(
        `story.scroll.container ${JSON.stringify(raw.container)} is not 'auto', 'page' or a selector, so the scroller is found from the steps.`,
      )
  }
  return { steps: steps.trim(), line, container }
}

/**
 * `story.controls` checked, with the defaults that depend on the rest of the
 * story: shown in a story the reader steps through, hidden in one the page's
 * scroll drives (the scroll is the control there), and always shown while
 * playback runs on its own, which a reader must be able to stop.
 */
function controlsOf(
  value: unknown,
  story: { scroll: boolean; autoplay: boolean; count: number; warnings: string[] },
): StoryControlsDriver {
  const { warnings } = story
  const options = isObject(value) ? value : {}
  const asked = typeof value === 'boolean' ? value : options.show
  if (asked !== undefined && asked !== true && asked !== false && asked !== 'auto') {
    warnings.push(
      `story.controls.show ${JSON.stringify(asked)} is not true, false or 'auto', so it is 'auto'.`,
    )
  }
  let show = asked === true || asked === false ? asked : !story.scroll
  if (story.autoplay && !show) {
    if (asked === false) {
      warnings.push(
        'story.autoplay plays with story.controls off, so a reader has no way to pause it. Leave the controls on, or pause it from your own control.',
      )
    } else show = true
  }

  let position: StoryControlsPosition = 'bottom'
  if (options.position !== undefined) {
    if (typeof options.position === 'string' && POSITIONS.includes(options.position)) {
      position = options.position as StoryControlsPosition
    } else
      warnings.push(
        `story.controls.position ${JSON.stringify(options.position)} is not a position, so the controls sit at the bottom.`,
      )
  }
  let indicator: StoryControlsDriver['indicator'] = story.count > MAX_DOTS ? 'counter' : 'dots'
  if (options.indicator !== undefined) {
    if (typeof options.indicator === 'string' && INDICATORS.includes(options.indicator)) {
      indicator = options.indicator as StoryControlsDriver['indicator']
    } else
      warnings.push(
        `story.controls.indicator ${JSON.stringify(options.indicator)} is not 'dots', 'counter' or 'none', so it is ignored.`,
      )
  }
  let play = story.autoplay
  if (options.play !== undefined) {
    if (typeof options.play === 'boolean') play = options.play
    else warnings.push(`story.controls.play ${JSON.stringify(options.play)} is not true or false.`)
  }
  return { show, position, indicator, play }
}

/** The URL parameter `story.deepLink` names, or null. `true` is `scene`. */
function deepLinkOf(value: unknown, warnings: string[]): string | null {
  if (value === undefined || value === null || value === false) return null
  if (value === true) return 'scene'
  if (typeof value === 'string' && value.trim()) return value.trim()
  warnings.push(
    `story.deepLink ${JSON.stringify(value)} is not true or a parameter name, so the URL does not follow the story.`,
  )
  return null
}

/** The layout a scene's word comes to: null for real boundaries. */
export function effectiveLayout(
  layout: SceneLayout | null,
  configured: DrawnLayout | null,
): DrawnLayout | null {
  if (layout === null) return configured
  return layout === 'none' ? null : layout
}

export function levelKeyOf(layout: DrawnLayout | null, drillPath: readonly string[]): string {
  return `${layoutKind(layout) ?? ''}|${drillPath.join('/')}`
}

function transitionOf(
  value: unknown,
  where: string,
  warnings: string[],
): ViewTransition | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string' && TRANSITIONS.includes(value)) return value as ViewTransition
  warnings.push(
    `${where}: transition ${JSON.stringify(value)} is not 'fly', 'ease' or 'jump', so it is ignored.`,
  )
  return undefined
}

function durationOf(value: unknown, where: string, warnings: string[]): number | undefined {
  if (value === undefined) return undefined
  if (isFiniteNumber(value) && value >= 0) return value
  warnings.push(
    `${where}: duration ${JSON.stringify(value)} is not a number of ms, so it is ignored.`,
  )
  return undefined
}

function easeOf(value: unknown, where: string, warnings: string[]): EasingName | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(EASINGS, value)) {
    return value as EasingName
  }
  warnings.push(`${where}: ease ${JSON.stringify(value)} is not an easing name, so it is ignored.`)
  return undefined
}

function textOf(value: unknown, where: string, warnings: string[]): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value
  warnings.push(`${where} is not text, so it is ignored.`)
  return undefined
}
