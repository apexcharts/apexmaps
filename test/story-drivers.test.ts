// @vitest-environment jsdom
/**
 * What drives a story besides `map.story`: the controls, the keyboard,
 * playback and its pause rules, the deep link and the scroll driver.
 *
 * The pure rules (which step is current, which scene a step drives, how the URL
 * is edited) are tested on their own. The rest runs on a real map, with the
 * page's geometry faked: jsdom lays nothing out, so each step reports a top
 * that moves with a fake scroll position, and the IntersectionObserver is a
 * stub the tests fire by hand. Real browsers scroll in the e2e suite.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import ApexMaps from '../src/ApexMaps'
import { activeStep, bindSteps, lineOffset } from '../src/story/ScrollDriver'
import { DeepLink, readParam, withParam, WRITE_DELAY } from '../src/story/DeepLink'
import { resolveLocale, DEFAULT_LOCALE } from '../src/core/Locale'
import type { ApexMapsOptions, StoryOptions, StoryScene } from '../src/types'
import {
  freshIds,
  flush,
  idle,
  installFrames,
  pump,
  registerLevels,
  storyOptions,
  uninstallFrames,
  until,
  type Ids,
} from './story-harness'

// --- the pure rules ---------------------------------------------------------

describe('the current step', () => {
  it('is the one with the greatest top at or above the line', () => {
    expect(activeStep([100, 400, 700], 450)).toBe(1)
    expect(activeStep([100, 400, 700], 400)).toBe(1)
    expect(activeStep([100, 400, 700], 399)).toBe(0)
  })

  it('stays on the last one crossed through a gap', () => {
    // Step 0 ends at 200, step 1 starts at 600: at 450 neither is under the line.
    expect(activeStep([-300, 600], 450)).toBe(0)
  })

  it('is never ambiguous for stacked or overlapping steps', () => {
    expect(activeStep([100, 100, 700], 450)).toBe(1)
    expect(activeStep([300, 100], 450)).toBe(0)
  })

  it('is none at the top, before any step has crossed', () => {
    expect(activeStep([500, 900], 450)).toBe(-1)
    expect(activeStep([], 450)).toBe(-1)
  })

  it('reaches the steps a short page cannot bring to the line, at its end', () => {
    expect(activeStep([-200, 500, 700], 450)).toBe(0)
    expect(activeStep([-200, 500, 700], 450, { bottom: 800 })).toBe(2)
    expect(activeStep([-200, 500, 900], 450, { bottom: 800 })).toBe(1)
  })

  it('reads the line as a fraction of the height, or pixels', () => {
    expect(lineOffset({ fraction: 0.25 }, 800)).toBe(200)
    expect(lineOffset({ px: 120 }, 800)).toBe(120)
  })
})

describe('binding steps to scenes', () => {
  const ids = ['intro', 'a', 'b', 'c']

  it('binds step n to scene n, naming the scenes no step reaches', () => {
    const { scenes, warnings } = bindSteps([null, null], ids, 0)
    expect(scenes).toEqual([0, 1])
    expect(warnings).toEqual(['no story step leads to "b", "c", so scrolling never reaches them.'])
  })

  it('says which steps drive no scene', () => {
    const { scenes, warnings } = bindSteps([null, null, null, null, null], ids, 0)
    expect(scenes).toEqual([0, 1, 2, 3, -1])
    expect(warnings).toEqual([
      'story.scroll found 5 steps for 4 scenes, so the last 1 drive no scene.',
    ])
  })

  it('binds by data-scene, leaving the opening scene to the top of the page', () => {
    const { scenes, warnings } = bindSteps(['a', 'b', 'c', 'a'], ids, 0)
    expect(scenes).toEqual([1, 2, 3, 1])
    expect(warnings).toEqual([])
  })

  it('warns about an unknown data-scene and a mix of named and unnamed steps', () => {
    const { scenes, warnings } = bindSteps(['a', null, 'zz', 'c'], ids, 0)
    expect(scenes).toEqual([1, -1, -1, 3])
    expect(warnings).toEqual([
      '1 of the story steps have no data-scene while others do, so they drive no scene. Give every step one, or none.',
      'a story step has data-scene "zz", which names no scene.',
      'no story step leads to "b", so scrolling never reaches it.',
    ])
  })
})

describe('the URL', () => {
  it('sets the parameter, keeping every other one as written and the hash', () => {
    expect(withParam('https://x.test/a?b=1+2&flag#top', 'scene', 'india')).toBe(
      'https://x.test/a?b=1+2&flag&scene=india#top',
    )
    expect(withParam('https://x.test/a?scene=old&b=2', 'scene', 'new')).toBe(
      'https://x.test/a?b=2&scene=new',
    )
    expect(withParam('https://x.test/a', 'my param', 'São Paulo')).toBe(
      'https://x.test/a?my%20param=S%C3%A3o%20Paulo',
    )
  })

  it('takes the parameter out for null, and the question mark with it when nothing is left', () => {
    expect(withParam('https://x.test/a?scene=b#h', 'scene', null)).toBe('https://x.test/a#h')
    expect(withParam('https://x.test/a?x=1&scene=b', 'scene', null)).toBe('https://x.test/a?x=1')
    expect(withParam('https://x.test/a?x=1', 'scene', null)).toBe('https://x.test/a?x=1')
  })

  it('reads the parameter', () => {
    expect(readParam('?scene=india&x=1', 'scene')).toBe('india')
    expect(readParam('?x=1', 'scene')).toBeNull()
  })

  it('writes at most once per half second, the last value, keeping history.state', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const state = { router: 7 }
    const calls: unknown[][] = []
    const win = {
      location: { href: 'https://x.test/p?x=1#h', search: '?x=1' },
      history: {
        state,
        replaceState: (...args: unknown[]) => calls.push(args),
      },
    } as unknown as Window
    const link = new DeepLink('scene', win)
    link.write('a')
    link.write('b')
    expect(calls).toEqual([])
    vi.advanceTimersByTime(WRITE_DELAY)
    expect(calls).toEqual([[state, '', 'https://x.test/p?x=1&scene=b#h']])
    // Nothing waiting, nothing written; a write that changes nothing is skipped.
    link.flush()
    link.write(null)
    vi.advanceTimersByTime(WRITE_DELAY)
    expect(calls).toHaveLength(1)
    link.write('c')
    link.destroy()
    vi.advanceTimersByTime(WRITE_DELAY)
    expect(calls).toHaveLength(1)
    vi.useRealTimers()
  })

  it('goes on without the URL when the engine refuses the write', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const win = {
      location: { href: 'https://x.test/p', search: '' },
      history: {
        state: null,
        replaceState: () => {
          throw new Error('SecurityError')
        },
      },
    } as unknown as Window
    const link = new DeepLink('scene', win)
    link.write('a')
    expect(() => vi.advanceTimersByTime(WRITE_DELAY)).not.toThrow()
    vi.useRealTimers()
  })
})

describe('the locale', () => {
  it('names the controls in English by default, and takes a translation one string at a time', () => {
    expect(DEFAULT_LOCALE.story).toMatchObject({
      group: 'Story',
      previous: 'Previous scene',
      next: 'Next scene',
      play: 'Play story',
      pause: 'Pause story',
      counter: '{index} / {count}',
    })
    const story = resolveLocale({ story: { next: 'Escena siguiente' } }).story
    expect(story.next).toBe('Escena siguiente')
    expect(story.previous).toBe('Previous scene')
  })
})

// --- on a map ---------------------------------------------------------------

let ids: Ids
let maps: ApexMaps[] = []

function scenes(): StoryScene[] {
  return [
    { id: 'top', label: 'Everything' },
    { id: 'ca-view', label: 'California', view: { fit: ['CA'] } },
    { id: 'ca', drillPath: ['CA'] },
    { id: 'tx', label: 'Texas', view: { fit: ['TX'] } },
  ]
}

function mount(options: ApexMapsOptions): ApexMaps {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const map = new ApexMaps(el, options)
  maps.push(map)
  return map
}

async function build(
  story: Partial<StoryOptions> = {},
  {
    list = scenes(),
    extra = {},
    settle = true,
  }: { list?: StoryScene[]; extra?: ApexMapsOptions; settle?: boolean } = {},
) {
  registerLevels(ids)
  const map = mount(storyOptions(ids, { scenes: list, ...story } as StoryOptions, extra))
  await until(map.render())
  // Playback keeps a timer going, so waiting for nothing to be pending would
  // play the whole story through.
  if (settle) await idle()
  else await pump(1)
  return map
}

function record(map: ApexMaps): string[] {
  const seen: string[] = []
  map.on('sceneChange', (e) => seen.push(`change:${e.id}:${e.trigger}`))
  map.on('sceneChangeEnd', (e) => seen.push(`end:${e.id}`))
  return seen
}

function playback(map: ApexMaps): string[] {
  const seen: string[] = []
  map.on('autoplayChange', (e) => seen.push(`${e.playing}:${e.reason}`))
  return seen
}

const liveRegion = (map: ApexMaps) =>
  map.element.querySelector('[aria-live="polite"]')?.textContent ?? ''
const controls = (map: ApexMaps) => map.element.querySelector<HTMLElement>('.apexmaps-story')
const button = (map: ApexMaps, name: string) =>
  map.element.querySelector<HTMLButtonElement>(`.apexmaps-story-${name}`)!
const dots = (map: ApexMaps) => [
  ...map.element.querySelectorAll<HTMLButtonElement>('.apexmaps-story-dot'),
]
const svgRoot = (map: ApexMaps) => map.element.querySelector('svg') as SVGSVGElement

function key(target: Element, name: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  return event
}

let motionListeners: ((event: { matches: boolean }) => void)[] = []
function stubMotion(reduced: boolean) {
  motionListeners = []
  vi.stubGlobal('matchMedia', ((query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: (_: string, listener: (event: { matches: boolean }) => void) =>
      motionListeners.push(listener),
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia)
}

/** A stand-in IntersectionObserver the tests fire by hand. */
class FakeObserver {
  static all: FakeObserver[] = []
  readonly targets = new Set<Element>()
  disconnected = false
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeObserver.all.push(this)
  }
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
    this.disconnected = true
  }
  takeRecords() {
    return []
  }
  fire(entry: Partial<IntersectionObserverEntry> = {}) {
    const entries = [...this.targets].map((target) => ({
      target,
      isIntersecting: true,
      intersectionRatio: 1,
      intersectionRect: { height: 300 } as DOMRectReadOnly,
      rootBounds: { height: 800 } as DOMRectReadOnly,
      ...entry,
    }))
    this.callback(entries as IntersectionObserverEntry[], this as unknown as IntersectionObserver)
  }
  static live() {
    return FakeObserver.all.filter((o) => !o.disconnected && o.targets.size)
  }
  /** The scroll driver's band at the line. */
  static band() {
    return FakeObserver.all.find((o) => !o.disconnected && o.options.rootMargin)
  }
  /** The playback rule watching how much of the map is in view. */
  static view() {
    return FakeObserver.all.find((o) => !o.disconnected && Array.isArray(o.options.threshold))
  }
}

beforeEach(() => {
  ids = freshIds('drivers')
  installFrames()
  FakeObserver.all = []
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  history.replaceState(null, '', '/')
})

afterEach(() => {
  for (const map of maps) {
    map.destroy()
    map.element.remove()
  }
  maps = []
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  uninstallFrames()
  history.replaceState(null, '', '/')
})

describe('the controls', () => {
  it('draws previous, a dot per scene and next, named from the locale', async () => {
    const map = await build()
    const group = controls(map)!
    expect(group.getAttribute('role')).toBe('group')
    expect(group.getAttribute('aria-label')).toBe('Story')
    expect(group.className).toBe('apexmaps-story apexmaps-story--bottom')
    expect([...group.children].map((c) => c.className)).toEqual([
      'apexmaps-story-button apexmaps-story-prev',
      'apexmaps-story-dots',
      'apexmaps-story-button apexmaps-story-next',
    ])
    expect(button(map, 'prev').getAttribute('aria-label')).toBe('Previous scene')
    expect(button(map, 'next').getAttribute('title')).toBe('Next scene')
    expect(dots(map).map((d) => d.getAttribute('aria-label'))).toEqual([
      'Scene 1 of 4: Everything',
      'Scene 2 of 4: California',
      'Scene 3 of 4',
      'Scene 4 of 4: Texas',
    ])
    // HTML over the plot, so an export never carries them.
    expect(group.closest('svg')).toBeNull()
  })

  it('marks the current dot and makes it the one tab stop, and the ends aria-disabled', async () => {
    const map = await build()
    const current = () => dots(map).map((d) => [d.getAttribute('aria-current'), d.tabIndex])
    expect(current()).toEqual([
      ['step', 0],
      [null, -1],
      [null, -1],
      [null, -1],
    ])
    expect(button(map, 'prev').getAttribute('aria-disabled')).toBe('true')
    expect(button(map, 'prev').disabled).toBe(false)
    expect(button(map, 'next').hasAttribute('aria-disabled')).toBe(false)
    void map.story!.goTo('tx')
    // The target moves at once, before the scene has landed.
    expect(current()[3]).toEqual(['step', 0])
    expect(button(map, 'next').getAttribute('aria-disabled')).toBe('true')
    expect(button(map, 'prev').hasAttribute('aria-disabled')).toBe(false)
    await idle()
  })

  it('wraps at the ends of a story that loops', async () => {
    const map = await build({ loop: true })
    expect(button(map, 'prev').hasAttribute('aria-disabled')).toBe(false)
    button(map, 'prev').click()
    expect(map.story!.id).toBe('tx')
    await idle()
  })

  it('steps with previous, next and the dots, as the controls, announcing the landing', async () => {
    const map = await build()
    const events = record(map)
    button(map, 'prev').click() // spent at the first scene
    button(map, 'next').click()
    await idle()
    expect(events).toEqual(['change:ca-view:controls', 'end:ca-view'])
    expect(liveRegion(map)).toBe('Scene 2 of 4: California')
    dots(map)[3].click()
    await idle()
    expect(map.story!.id).toBe('tx')
    expect(events.slice(-2)).toEqual(['change:tx:controls', 'end:tx'])
  })

  it('moves with the arrows, Home and End inside the group, focus following the dot', async () => {
    const map = await build()
    dots(map)[0].focus()
    key(dots(map)[0], 'ArrowRight')
    expect(map.story!.id).toBe('ca-view')
    expect(document.activeElement).toBe(dots(map)[1])
    key(dots(map)[1], 'End')
    expect(map.story!.id).toBe('tx')
    expect(document.activeElement).toBe(dots(map)[3])
    key(dots(map)[3], 'ArrowRight') // the end of a story that does not loop
    expect(map.story!.id).toBe('tx')
    key(button(map, 'next'), 'Home')
    expect(map.story!.id).toBe('top')
    // From a button, focus stays on the button.
    expect(document.activeElement).toBe(dots(map)[3])
    await idle()
  })

  it('counts a long story instead of drawing dots', async () => {
    const list = Array.from({ length: 13 }, (_, i) => ({ id: `s${i}` }))
    const map = await build({}, { list })
    const counter = map.element.querySelector('.apexmaps-story-counter')!
    expect(dots(map)).toHaveLength(0)
    expect(counter.textContent).toBe('1 / 13')
    void map.story!.goTo('s4')
    expect(counter.textContent).toBe('5 / 13')
    await idle()
  })

  it('goes where the options put it, and comes off with show: false', async () => {
    const map = await build({ controls: { position: 'top-left', indicator: 'none' } })
    expect(controls(map)!.className).toBe('apexmaps-story apexmaps-story--top-left')
    expect(dots(map)).toHaveLength(0)
    await map.updateOptions({ story: { controls: false } as StoryOptions })
    await idle()
    expect(controls(map)).toBeNull()
  })

  it('is retitled by a new locale, without being rebuilt', async () => {
    const map = await build()
    const group = controls(map)
    await map.updateOptions({
      locale: { story: { next: 'Escena siguiente', sceneLabelled: 'Escena {index}: {label}' } },
    })
    await idle()
    expect(controls(map)).toBe(group)
    expect(button(map, 'next').getAttribute('aria-label')).toBe('Escena siguiente')
    expect(dots(map)[1].getAttribute('aria-label')).toBe('Escena 2: California')
  })

  it('goes with the story, and with the map', async () => {
    const map = await build()
    await map.updateOptions({ story: undefined })
    await idle()
    expect(controls(map)).toBeNull()
    await map.updateOptions({ story: { scenes: scenes() } })
    await idle()
    expect(controls(map)).not.toBeNull()
    map.destroy()
    expect(controls(map)).toBeNull()
  })
})

describe('the keyboard', () => {
  it('steps on with PageDown and back with PageUp on the map, as the keyboard', async () => {
    const map = await build()
    const events = record(map)
    const down = key(svgRoot(map), 'PageDown')
    expect(down.defaultPrevented).toBe(true)
    await idle()
    expect(events).toEqual(['change:ca-view:keyboard', 'end:ca-view'])
    expect(liveRegion(map)).toBe('Scene 2 of 4: California')
    key(button(map, 'next'), 'PageUp')
    await idle()
    expect(map.story!.id).toBe('top')
  })

  it('leaves the key to the page at an end, with a modifier, or outside the map surface', async () => {
    const map = await build()
    expect(key(svgRoot(map), 'PageUp').defaultPrevented).toBe(false)
    expect(key(svgRoot(map), 'PageDown', { shiftKey: true }).defaultPrevented).toBe(false)
    // A host's own input inside the container keeps its keys.
    const input = document.createElement('input')
    map.element.appendChild(input)
    expect(key(input, 'PageDown').defaultPrevented).toBe(false)
    expect(map.story!.id).toBe('top')
  })

  it('leaves the arrows on the map to walking its features', async () => {
    const map = await build()
    key(svgRoot(map), 'ArrowRight')
    expect(map.story!.id).toBe('top')
  })
})

describe('playback', () => {
  const list: StoryScene[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

  it('starts on its own once the opening scene lands, and announces nothing as it goes', async () => {
    const map = await build(
      { autoplay: { dwell: 300 }, transition: 'jump' },
      { list, settle: false },
    )
    const events = record(map)
    expect(map.story!.playing).toBe(true)
    expect(button(map, 'play').getAttribute('aria-label')).toBe('Pause story')
    await pump(20)
    expect(events).toEqual(['change:b:autoplay', 'end:b'])
    expect(liveRegion(map)).toBe('')
  })

  it('reports the start', async () => {
    registerLevels(ids)
    const map = mount(
      storyOptions(ids, { scenes: list, autoplay: true, transition: 'jump' } as StoryOptions),
    )
    const changes = playback(map)
    await until(map.render())
    await flush()
    expect(changes).toEqual(['true:start'])
  })

  it('does not start on its own under reduced motion, and the play button starts it', async () => {
    stubMotion(true)
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    const changes = playback(map)
    expect(map.story!.playing).toBe(false)
    expect(button(map, 'play').getAttribute('aria-label')).toBe('Play story')
    button(map, 'play').click()
    expect(map.story!.playing).toBe(true)
    expect(changes).toEqual(['true:controls'])
    expect(button(map, 'play').getAttribute('aria-label')).toBe('Pause story')
    button(map, 'play').click()
    expect(changes).toEqual(['true:controls', 'false:controls'])
  })

  it('stops when the reader asks for reduced motion mid-play', async () => {
    stubMotion(false)
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    const changes = playback(map)
    for (const listener of motionListeners) listener({ matches: true })
    expect(map.story!.playing).toBe(false)
    expect(changes).toEqual(['false:reducedMotion'])
  })

  it('holds while a mouse is over the map, not over the controls, and never for a touch', async () => {
    const map = await build(
      { autoplay: { dwell: 300 }, transition: 'jump' },
      { list, settle: false },
    )
    const changes = playback(map)
    const over = (target: Element, pointerType: string) =>
      target.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType }))
    over(svgRoot(map), 'touch')
    expect(map.story!.playing).toBe(true)
    over(button(map, 'next'), 'mouse')
    expect(map.story!.playing).toBe(true)
    over(svgRoot(map), 'mouse')
    expect(map.story!.playing).toBe(false)
    // Held, not stopped: the button still offers to pause.
    expect(button(map, 'play').getAttribute('aria-label')).toBe('Pause story')
    await pump(40)
    expect(map.story!.id).toBe('a')
    map.element.dispatchEvent(new window.PointerEvent('pointerleave', { pointerType: 'mouse' }))
    expect(map.story!.playing).toBe(true)
    await pump(20)
    expect(map.story!.id).toBe('b')
    expect(changes).toEqual(['false:interaction', 'true:interaction'])
  })

  it('stops when keyboard focus arrives, until the reader plays again', async () => {
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    const changes = playback(map)
    button(map, 'next').dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(map.story!.playing).toBe(false)
    expect(button(map, 'play').getAttribute('aria-label')).toBe('Play story')
    button(map, 'play').click()
    expect(changes).toEqual(['false:interaction', 'true:controls'])
  })

  it('does not stop for focus a press brought, so Pause is not undone by its own press', async () => {
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    const play = button(map, 'play')
    play.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }))
    play.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(map.story!.playing).toBe(true)
    play.click()
    expect(map.story!.playing).toBe(false)
  })

  it('holds in a hidden tab and while the map is mostly out of view, resuming after', async () => {
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    const changes = playback(map)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(map.story!.playing).toBe(false)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(map.story!.playing).toBe(true)
    const view = FakeObserver.view()!
    view.fire({ intersectionRatio: 0.2, intersectionRect: { height: 60 } as DOMRectReadOnly })
    expect(map.story!.playing).toBe(false)
    // Taller than the window: a small share of it can still fill the view.
    view.fire({ intersectionRatio: 0.3, intersectionRect: { height: 500 } as DOMRectReadOnly })
    expect(map.story!.playing).toBe(true)
    expect(changes).toEqual(['false:hidden', 'true:hidden', 'false:hidden', 'true:hidden'])
  })

  it('keeps a pause through the end of a hold', async () => {
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    svgRoot(map).dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    )
    map.story!.pause()
    map.element.dispatchEvent(new window.PointerEvent('pointerleave', { pointerType: 'mouse' }))
    expect(map.story!.playing).toBe(false)
    await pump(40)
    expect(map.story!.id).toBe('a')
  })

  it('keeps a hold through new playback options, reporting nothing that did not happen', async () => {
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    const changes = playback(map)
    svgRoot(map).dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    )
    await map.updateOptions({ story: { autoplay: { dwell: 500 } } as StoryOptions })
    await flush()
    expect(map.story!.playing).toBe(false)
    map.element.dispatchEvent(new window.PointerEvent('pointerleave', { pointerType: 'mouse' }))
    expect(map.story!.playing).toBe(true)
    expect(changes).toEqual(['false:interaction', 'true:interaction'])
    // Taking the story away while held says nothing either.
    svgRoot(map).dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    )
    await map.updateOptions({ story: undefined })
    await flush()
    expect(changes).toEqual(['false:interaction', 'true:interaction', 'false:interaction'])
  })

  it('stops when the options take autoplay away, and lets go of its holds', async () => {
    const map = await build({ autoplay: { dwell: 300 } }, { list, settle: false })
    const changes = playback(map)
    await map.updateOptions({ story: { autoplay: false } as StoryOptions })
    await idle()
    expect(map.story!.playing).toBe(false)
    expect(changes).toEqual(['false:api'])
    expect(FakeObserver.view()).toBeUndefined()
  })
})

describe('the deep link', () => {
  it('opens on the scene the URL names, as a cut, and follows the story after', async () => {
    const state = { router: 'kept' }
    history.replaceState(state, '', '/page?x=1&scene=ca#here')
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: scenes(), deepLink: true } as StoryOptions))
    const events = record(map)
    await until(map.render())
    await idle()
    expect(events).toEqual(['change:ca:deepLink', 'end:ca'])
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
    const replace = vi.spyOn(history, 'replaceState')
    await until(map.story!.goTo('tx'))
    await idle()
    expect(location.search).toBe('?x=1&scene=tx')
    expect(location.hash).toBe('#here')
    expect(history.state).toEqual(state)
    // Back at the opening scene the parameter goes.
    await until(map.story!.goTo('top'))
    await idle()
    expect(location.search).toBe('?x=1')
    expect(replace).toHaveBeenCalledTimes(2)
  })

  it('writes once for a burst of landings', async () => {
    const map = await build({ deepLink: 'chapter', transition: 'jump' })
    const replace = vi.spyOn(history, 'replaceState')
    await until(map.story!.goTo('ca-view'))
    await until(map.story!.goTo('tx'))
    await idle()
    expect(replace).toHaveBeenCalledTimes(1)
    expect(location.search).toBe('?chapter=tx')
  })

  it('warns about a scene the link names that the story does not have', async () => {
    history.replaceState(null, '', '/?scene=nowhere')
    const map = await build({ deepLink: true })
    expect(map.story!.id).toBe('top')
    expect(map.warnings).toContain(
      'the link asks for story scene "nowhere", which this story does not have, so it opens where it would have anyway.',
    )
  })

  it('warns when two maps claim one parameter', async () => {
    const first = await build({ deepLink: true })
    const second = await build({ deepLink: true })
    expect(first.warnings.some((w) => w.includes('another map'))).toBe(false)
    expect(second.warnings).toContainEqual(expect.stringContaining('another map on this page'))
  })

  it('reads the URL only at the first render', async () => {
    const map = await build({ deepLink: true })
    history.replaceState(null, '', '/?scene=tx')
    await map.updateOptions({ story: { deepLink: 'scene' } as StoryOptions })
    await idle()
    expect(map.story!.id).toBe('top')
  })
})

// --- the scroll driver ------------------------------------------------------

/** A page 800px tall that scrolls, whose steps report tops that move with it. */
const page = { y: 0, height: 800, total: 4000 }
const clamp = (y: number) => Math.max(0, Math.min(page.total - page.height, y))

function installPage() {
  page.y = 0
  page.total = 4000
  const root = document.documentElement
  Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => page.height })
  Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => page.total })
  Object.defineProperty(root, 'scrollTop', {
    configurable: true,
    get: () => page.y,
    set: (y: number) => (page.y = y),
  })
  Object.defineProperty(document, 'scrollingElement', { configurable: true, get: () => root })
  ;(window as unknown as { onscrollend: null }).onscrollend = null
  return vi.fn((options: ScrollToOptions) => (page.y = clamp(page.y + (options.top ?? 0))))
}

function uninstallPage() {
  const root = document.documentElement as unknown as Record<string, unknown>
  delete root.clientHeight
  delete root.scrollHeight
  delete root.scrollTop
  delete (document as unknown as Record<string, unknown>).scrollingElement
  delete (window as unknown as Record<string, unknown>).onscrollend
}

/** A step at `top` in page coordinates. */
function step(top: number, scene?: string, parent: HTMLElement = document.body): HTMLElement {
  const el = document.createElement('section')
  el.className = 'step'
  if (scene) el.dataset.scene = scene
  el.getBoundingClientRect = () => ({ top: top - page.y, bottom: top - page.y + 300 }) as DOMRect
  parent.appendChild(el)
  return el
}

/** Scroll the fake page and let the driver hear of it. */
async function scrollTo(y: number, end = true) {
  page.y = clamp(y)
  FakeObserver.band()?.fire()
  if (end) window.dispatchEvent(new Event('scrollend'))
  await pump(2)
  await flush()
}

describe('the scroll driver', () => {
  let scrollBy: ReturnType<typeof installPage>

  beforeEach(() => {
    scrollBy = installPage()
    vi.stubGlobal('scrollBy', scrollBy)
  })

  afterEach(() => uninstallPage())

  /** Steps at 1000, 1600, 2200 and 2800; the line is at 400 on screen. */
  function steps() {
    return [step(1000), step(1600), step(2200), step(2800)]
  }

  it('opens on the scene the page already shows', async () => {
    steps()
    page.y = 1300 // step 1 is at 300, above the line
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: scenes(), scroll: '.step' } as StoryOptions))
    const events = record(map)
    await until(map.render())
    await idle()
    expect(events).toEqual(['change:ca-view:start', 'end:ca-view'])
  })

  it('asks only when the scene at the line changes, skipping what a flick passes', async () => {
    steps()
    const map = await build({ scroll: '.step' })
    const events = record(map)
    await scrollTo(100) // nothing crossed yet
    expect(events).toEqual([])
    await scrollTo(2500) // past steps 0, 1 and 2 at once
    await idle()
    expect(events).toEqual(['change:tx:scroll', 'end:tx'])
    await scrollTo(2000)
    await idle()
    expect(events.slice(-2)).toEqual(['change:ca:scroll', 'end:ca'])
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
  })

  it('announces nothing for the scroll, which the reader is already reading', async () => {
    steps()
    const map = await build({ scroll: '.step' })
    await scrollTo(1300)
    await idle()
    expect(map.story!.id).toBe('ca-view')
    expect(liveRegion(map)).toBe('')
    // Nor for a goTo, which brings the step to the line for the reader to read.
    await until(map.story!.goTo('tx'))
    await idle()
    expect(liveRegion(map)).toBe('')
  })

  it('marks the current step, and only its own marks come off', async () => {
    const list = steps()
    list[3].setAttribute('aria-current', 'page') // the host's, left alone
    const map = await build({ scroll: '.step' })
    expect(list.map((s) => s.getAttribute('aria-current'))).toEqual(['step', null, null, 'page'])
    await scrollTo(1300)
    expect(list.map((s) => s.getAttribute('aria-current'))).toEqual([null, 'step', null, 'page'])
    map.destroy()
    expect(list.map((s) => s.getAttribute('aria-current'))).toEqual([null, null, null, 'page'])
  })

  it('scrolls a step to the line for goTo, holding the target until it arrives', async () => {
    steps()
    const map = await build({ scroll: '.step' })
    const events = record(map)
    scrollBy.mockImplementation(() => 0) // the scroll is in flight; the test moves the page
    void map.story!.goTo('tx')
    expect(scrollBy).toHaveBeenCalledWith({ top: 2400, behavior: 'smooth' })
    // Passing steps 1 and 2 on the way asks for nothing.
    await scrollTo(1300, false)
    await scrollTo(1900, false)
    await scrollTo(2400, false)
    await idle()
    expect(events).toEqual(['change:tx:api', 'end:tx'])
    // Arrived, so the scroll leads again.
    await scrollTo(1300)
    await idle()
    expect(events.slice(-2)).toEqual(['change:ca-view:scroll', 'end:ca-view'])
  })

  it('lets go of a scroll the reader took over, and follows where they left it', async () => {
    steps()
    const map = await build({ scroll: '.step' })
    const events = record(map)
    scrollBy.mockImplementation(() => 0)
    void map.story!.goTo('tx')
    await scrollTo(1300, false)
    // Past the cap on holding the target, the scroll is the reader's again.
    await idle()
    expect(events).toEqual(['change:tx:api', 'end:tx', 'change:ca-view:scroll', 'end:ca-view'])
  })

  it('keeps the scene asked for when the scroll stops short at its end', async () => {
    step(1000)
    step(1600)
    step(2200)
    step(2400)
    page.total = 2500 // the last two steps cannot reach the line
    const map = await build({ scroll: '.step' })
    void map.story!.goTo('ca')
    await idle()
    // At the end of the page, where the last step on screen would be current.
    expect(page.y).toBe(1700)
    await scrollTo(1700)
    await idle()
    expect(map.story!.id).toBe('ca')
    expect(map.warnings).toContainEqual(expect.stringContaining('Leave some space after the last'))
  })

  it('scrolls at once under reduced motion', async () => {
    steps()
    stubMotion(true)
    const map = await build({ scroll: '.step' })
    void map.story!.next()
    expect(scrollBy).toHaveBeenCalledWith({ top: 1200, behavior: 'instant' })
    await idle()
  })

  it('lands a scene with no step directly', async () => {
    steps()
    const list = [...scenes(), { id: 'extra' }]
    const map = await build({ scroll: '.step' }, { list })
    expect(await until(map.story!.goTo('extra'))).toBe(true)
    expect(scrollBy).not.toHaveBeenCalled()
    expect(map.warnings).toContain('no story step leads to "extra", so scrolling never reaches it.')
  })

  it('binds steps by data-scene, with the opening scene at the top', async () => {
    step(1000, 'ca')
    step(1600, 'tx')
    const map = await build({ scroll: { steps: '.step', line: '200px' } })
    const events = record(map)
    await scrollTo(850) // at 150, past a line 200px down
    await idle()
    expect(events).toEqual(['change:ca:scroll', 'end:ca'])
    await scrollTo(0)
    await idle()
    expect(map.story!.id).toBe('top')
  })

  it('finds steps added after the map, and warns while there are none', async () => {
    const map = await build({ scroll: '.step' })
    expect(map.warnings).toContainEqual(expect.stringContaining('matched nothing'))
    steps()
    await flush() // the mutation record
    await pump(2)
    await scrollTo(1300)
    await idle()
    expect(map.story!.id).toBe('ca-view')
  })

  it('looks for the steps again only when the page changes them, not when the map redraws', async () => {
    const list = steps()
    const map = await build({ scroll: '.step' })
    const query = vi.spyOn(Document.prototype, 'querySelectorAll')
    const lookups = () => query.mock.calls.filter(([selector]) => selector === '.step').length
    map.updateSeries([...map.userOptions.series!])
    await map.updateOptions({ dataLabels: { enabled: true } })
    await flush()
    await pump(3)
    expect(lookups()).toBe(0)
    list[3].remove()
    await flush()
    await pump(2)
    expect(lookups()).toBe(1)
  })

  it('binds the steps again when the options add a scene', async () => {
    steps()
    step(3400)
    const map = await build({ scroll: '.step' })
    expect(map.warnings).toContain(
      'story.scroll found 5 steps for 4 scenes, so the last 1 drive no scene.',
    )
    await map.updateOptions({
      story: { scenes: [...scenes(), { id: 'more', drillPath: [] }] } as StoryOptions,
    })
    await idle()
    await scrollTo(3100)
    await idle()
    expect(map.story!.id).toBe('more')
  })

  it('makes a focused step current until the scroll moves on', async () => {
    const list = steps()
    const map = await build({ scroll: '.step' })
    const link = document.createElement('a')
    link.href = '#'
    list[2].appendChild(link)
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }))
    await idle()
    expect(map.story!.id).toBe('ca')
    await scrollTo(0) // geometry unchanged: focus still wins
    expect(map.story!.id).toBe('ca')
    await scrollTo(1300)
    await idle()
    expect(map.story!.id).toBe('ca-view')
  })

  it('jumps to the step a deep link names from the top, and ignores it on a restored page', async () => {
    steps()
    history.replaceState(null, '', '/?scene=tx')
    const map = await build({ scroll: '.step', deepLink: true })
    expect(map.story!.id).toBe('tx')
    expect(scrollBy).toHaveBeenCalledWith({ top: 2400, behavior: 'instant' })

    scrollBy.mockClear()
    page.y = 1300
    history.replaceState(null, '', '/?scene=tx')
    const restored = await build({ scroll: '.step', deepLink: true })
    expect(restored.story!.id).toBe('ca-view')
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('tears every observer down with the map, and later scrolling touches nothing', async () => {
    steps()
    const map = await build({ scroll: '.step' })
    expect(FakeObserver.live()).toHaveLength(1)
    const events = record(map)
    map.destroy()
    expect(FakeObserver.live()).toHaveLength(0)
    page.y = 2500
    expect(() => window.dispatchEvent(new Event('scrollend'))).not.toThrow()
    await pump(3)
    expect(events).toEqual([])
  })

  it('leaves the page its scroll: no wheel, drag, globe spin or zoom buttons unless asked', async () => {
    steps()
    const map = await build({ scroll: '.step' })
    const interaction = (
      map as unknown as { _interactionOptions(): ApexMapsOptions['interaction'] }
    )._interactionOptions()
    expect(interaction?.zoom?.wheel).toBe(false)
    expect(interaction?.pan?.enabled).toBe(false)
    expect(interaction?.rotate?.enabled).toBe(false)
    expect(map.element.querySelector('.apexmaps-zoom')).toBeNull()
    expect(controls(map)).toBeNull()
    // Pinch is still the map's, so only the page's scroll is left to the page.
    expect(svgRoot(map).style.touchAction).toBe('pan-x pan-y')
    // PageDown belongs to the page here.
    expect(key(svgRoot(map), 'PageDown').defaultPrevented).toBe(false)

    const asked = await build(
      { scroll: '.step' },
      { extra: { interaction: { zoom: { wheel: true, controls: true } } } },
    )
    expect(asked.element.querySelector('.apexmaps-zoom')).not.toBeNull()
    expect(asked.warnings).toContainEqual(
      expect.stringContaining('interaction.zoom.wheel is on in a scroll story'),
    )
  })

  it('gives the gestures back when the story stops being scroll driven', async () => {
    steps()
    const map = await build({ scroll: '.step' })
    expect(map.element.querySelector('.apexmaps-zoom')).toBeNull()
    await map.updateOptions({ story: { scenes: scenes() } as StoryOptions }, {})
    await map.updateOptions({ story: { scroll: undefined } as unknown as StoryOptions })
    await idle()
    expect(map.element.querySelector('.apexmaps-zoom')).not.toBeNull()
    expect(FakeObserver.band()).toBeUndefined()
  })
})
