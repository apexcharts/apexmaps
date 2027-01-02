// @vitest-environment jsdom
/**
 * The story engine, driven through `map.story`.
 *
 * Every test here comes down to one question: whatever route the map took to a
 * scene, and whatever cut that route short, does it land on exactly what a
 * fresh map opened on that scene shows? The fresh map is the oracle: it lands
 * the scene as a cut, which is the same sequence with no time taken.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// The motion budget, switchable to its cheap tier, which large maps reach and
// these small fixtures cannot.
const budget = vi.hoisted(() => ({ cheap: false }))
vi.mock('../src/utils/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/motion')>()
  return {
    ...actual,
    motionBudget: (...args: Parameters<typeof actual.motionBudget>) =>
      budget.cheap ? { animate: true, properties: 'cheap' as const } : actual.motionBudget(...args),
  }
})

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import ApexMaps from '../src/ApexMaps'
import { _resetRegistry } from '../src/core/MapRegistry'
import {
  setGeoSource,
  DEFAULT_GEO_SOURCE,
  installCatalogue,
  _resetGeoLoads,
} from '../src/core/GeoCatalogue'
import type { ApexMapsOptions, StoryOptions, StoryScene } from '../src/types'
import type { Series } from '../src/types'
import {
  ALT_ROWS,
  CLEAN,
  COUNTIES,
  ROWS,
  STATES,
  freshIds,
  flush,
  idle,
  installFrames,
  leftovers,
  levelSeries,
  pump,
  registerLevels,
  snapshot,
  storyOptions,
  uninstallFrames,
  until,
  when,
  type Ids,
} from './story-harness'

let ids: Ids
let maps: ApexMaps[] = []

function scenes(): StoryScene[] {
  return [
    { id: 'top', label: 'Everything' },
    { id: 'ca-view', label: 'California', view: { fit: ['CA'] }, annotations: ['ca-note'] },
    { id: 'ca', drillPath: ['CA'], selection: ['06037'] },
    { id: 'la', drillPath: ['CA', '06037'], series: [levelSeries(ids, 'Alt', ALT_ROWS)] },
    { id: 'tx', drillPath: ['TX'], view: { center: [16, 6], zoom: 2 } },
    { id: 'back', drillPath: [], selection: ['TX'], series: null },
    { id: 'turn', view: { rotate: [30, 0], zoom: 1.5 }, annotations: [] },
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
    gate = {},
    extra = {},
    list = scenes(),
  }: {
    gate?: { counties?: boolean; tracts?: boolean }
    extra?: ApexMapsOptions
    list?: StoryScene[]
  } = {},
) {
  const release = registerLevels(ids, gate)
  const map = mount(storyOptions(ids, { scenes: list, ...story } as StoryOptions, extra))
  await until(map.render())
  await idle()
  return { map, release }
}

/** A fresh map opened on `scene`, as a cut: what every route has to land on. */
async function oracle(
  scene: string | number,
  { extra = {}, list = scenes() }: { extra?: ApexMapsOptions; list?: StoryScene[] } = {},
) {
  const map = mount(storyOptions(ids, { scenes: list, initial: scene } as StoryOptions, extra))
  await until(map.render())
  await idle()
  return snapshot(map)
}

/** Every scene event, in order, as `change:id:trigger` and `end:id`. */
function record(map: ApexMaps): string[] {
  const seen: string[] = []
  map.on('sceneChange', (e) => seen.push(`change:${e.id}:${e.trigger}`))
  map.on('sceneChangeEnd', (e) => seen.push(`end:${e.id}${e.exact ? '' : ':inexact'}`))
  return seen
}

beforeEach(() => {
  ids = freshIds('story')
  budget.cheap = false
  installFrames()
})

function stubReducedMotion() {
  vi.stubGlobal('matchMedia', ((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia)
}

/** How many frames it takes `promise` to settle. */
async function framesFor(promise: Promise<unknown>): Promise<number> {
  let done = false
  void promise.then(() => (done = true))
  await flush()
  let frames = 0
  while (!done && frames < 600) {
    await pump()
    frames++
  }
  return frames
}

const liveRegion = (map: ApexMaps) =>
  map.element.querySelector('[aria-live="polite"]')?.textContent ?? ''
const description = (map: ApexMaps) => map.element.querySelector('svg desc')?.textContent ?? ''

afterEach(() => {
  for (const map of maps) {
    map.destroy()
    map.element.remove()
  }
  maps = []
  vi.restoreAllMocks()
  uninstallFrames()
})

describe('the handle', () => {
  it('opens on the first scene, announcing it as the start', async () => {
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: scenes() }))
    const events = record(map)
    expect(map.story).not.toBeNull()
    await until(map.render())
    await idle()
    expect(events).toEqual(['change:top:start', 'end:top'])
    expect(map.story!.index).toBe(0)
    expect(map.story!.id).toBe('top')
    expect(map.story!.count).toBe(7)
    expect(map.story!.settled).toBe(true)
    expect(map.story!.scene.label).toBe('Everything')
  })

  it('is null without scenes', async () => {
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: [] }))
    await until(map.render())
    expect(map.story).toBeNull()
  })

  it('lands each scene exactly as a cold map opened on it', async () => {
    const { map } = await build()
    for (const scene of scenes()) {
      expect(await until(map.story!.goTo(scene.id))).toBe(true)
      await idle()
      expect(snapshot(map), scene.id).toEqual(await oracle(scene.id))
      expect(leftovers(map)).toEqual(CLEAN)
    }
  })

  it('shows what each scene says', async () => {
    const { map } = await build()
    const at = async (id: string) => {
      await until(map.story!.goTo(id))
      await idle()
      return snapshot(map)
    }
    const top = await at('top')
    expect(top).toMatchObject({
      drill: [],
      selection: [],
      annotations: ['static'],
      series: 'Sales',
    })
    expect(top.camera).toEqual({ k: 1, x: 0, y: 0 })

    const view = await at('ca-view')
    // The static note sits off screen at this zoom, so only the scene's shows.
    expect(view.annotations).toEqual(['ca-note'])
    expect(view.camera.k).toBeGreaterThan(1.5)

    expect(await at('ca')).toMatchObject({
      drill: ['CA'],
      selection: ['06037'],
      camera: { k: 1, x: 0, y: 0 },
    })
    const la = await at('la')
    expect(la).toMatchObject({ drill: ['CA', '06037'], selection: [], series: 'Alt' })
    expect(Object.keys(la.fills).sort()).toEqual(['T1', 'T2'])

    const tx = await at('tx')
    expect(tx).toMatchObject({ drill: ['TX'], series: 'Alt' })
    expect(tx.camera.k).toBe(2)

    expect(await at('back')).toMatchObject({ drill: [], selection: ['TX'], series: 'Sales' })
    const turn = await at('turn')
    expect(turn.rotation).toEqual([30, 0, 0])
    expect(turn.camera.k).toBe(1.5)
    expect(turn.annotations).toEqual(['static'])
    // Back at the top, the level's own rotation returns with the opening view.
    expect((await at('top')).rotation).toEqual([0, 0, 0])
  })
})

describe('the scheduler', () => {
  it('resolves a replaced request false and the last one true, announcing each target', async () => {
    const { map } = await build()
    const events = record(map)
    const first = map.story!.goTo('ca-view')
    const second = map.story!.goTo('tx')
    const third = map.story!.goTo('turn')
    expect(map.story!.index).toBe(6)
    expect(await until(third)).toBe(true)
    expect(await first).toBe(false)
    expect(await second).toBe(false)
    await idle()
    expect(events).toEqual(['change:ca-view:api', 'change:tx:api', 'change:turn:api', 'end:turn'])
    // A burst within one task runs one apply: the trail to TX was never walked.
    expect(map.drillPath).toEqual([])
    expect(snapshot(map)).toEqual(await oracle('turn'))
  })

  it('lands goTo(a), goTo(b), goTo(a) exactly where goTo(a) does', async () => {
    const { map } = await build()
    await until(map.story!.goTo('ca'))
    await idle()
    void map.story!.goTo('tx')
    await pump(2)
    const back = map.story!.goTo('ca')
    expect(await until(back)).toBe(true)
    await idle()
    expect(snapshot(map)).toEqual(await oracle('ca'))
    expect(leftovers(map)).toEqual(CLEAN)
  })

  it('hands back the promise already on its way for the scene on its way', async () => {
    const { map } = await build()
    const first = map.story!.goTo('ca-view')
    expect(map.story!.goTo('ca-view')).toBe(first)
    expect(await until(first)).toBe(true)
  })

  it('puts a landed scene back, silently, when asked for it again', async () => {
    const { map } = await build()
    await until(map.story!.goTo('ca-view'))
    await idle()
    const landed = snapshot(map)
    // A reader's pan: the gesture stops the camera, then moves it.
    map.camera!.stop()
    map.camera!.panBy(40, 10)
    expect(map.story!.settled).toBe(false)
    const events = record(map)
    expect(await until(map.story!.goTo('ca-view'))).toBe(true)
    await idle()
    expect(events).toEqual([])
    expect(snapshot(map)).toEqual(landed)
    expect(map.story!.settled).toBe(true)
  })

  it('answers false for a scene it does not have', async () => {
    const { map } = await build()
    expect(await map.story!.goTo('nowhere')).toBe(false)
    expect(await map.story!.goTo(99)).toBe(false)
    expect(map.story!.index).toBe(0)
  })

  it('steps with next and prev, stopping at the ends unless the story loops', async () => {
    const { map } = await build()
    expect(await map.story!.prev()).toBe(false)
    expect(await until(map.story!.next())).toBe(true)
    expect(map.story!.id).toBe('ca-view')
    expect(await until(map.story!.prev())).toBe(true)
    expect(map.story!.id).toBe('top')
    await until(map.story!.goTo('turn'))
    expect(await map.story!.next()).toBe(false)

    const looped = await build({ loop: true })
    await until(looped.map.story!.goTo('turn'))
    expect(await until(looped.map.story!.next())).toBe(true)
    expect(looped.map.story!.id).toBe('top')
    expect(await until(looped.map.story!.prev())).toBe(true)
    expect(looped.map.story!.id).toBe('turn')
  })

  it('opens on the scene a goTo before the first render picked, as the start', async () => {
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: scenes() }))
    const events = record(map)
    const early = map.story!.goTo('tx')
    await until(map.render())
    expect(await until(early)).toBe(true)
    await idle()
    expect(events).toEqual(['change:tx:start', 'end:tx'])
    expect(snapshot(map)).toEqual(await oracle('tx'))
  })

  it('resolves a goTo before the first render false when a later one replaces it', async () => {
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: scenes() }))
    const replaced = map.story!.goTo('ca')
    const again = map.story!.goTo('tx')
    const last = map.story!.goTo('tx')
    await until(map.render())
    expect(await until(last)).toBe(true)
    expect(await again).toBe(true)
    expect(await replaced).toBe(false)
    expect(map.story!.id).toBe('tx')
  })

  it('resolves a goTo made from a sceneChange listener true, and the one it redirected false', async () => {
    const { map } = await build()
    const events = record(map)
    let redirected: Promise<boolean> | null = null
    map.on('sceneChange', (e) => {
      if (e.id === 'ca-view' && !redirected) redirected = map.story!.goTo('tx')
    })
    const asked = map.story!.goTo('ca-view')
    expect(redirected).not.toBeNull()
    expect(await until(redirected!)).toBe(true)
    expect(await asked).toBe(false)
    await idle()
    expect(events).toEqual(['change:ca-view:api', 'change:tx:api', 'end:tx'])
    expect(map.story!.id).toBe('tx')
    expect(snapshot(map)).toEqual(await oracle('tx'))
  })

  it('lands with the trigger of the request that redirected it', async () => {
    const { map } = await build()
    const ends: string[] = []
    map.on('sceneChangeEnd', (e) => ends.push(`${e.id}:${e.trigger}`))
    let redirected = false
    map.on('sceneChange', () => {
      if (redirected) return
      redirected = true
      void map.story!.request(4, 'autoplay')
    })
    await until(map.story!.goTo('ca-view'))
    await idle()
    expect(ends).toEqual(['tx:autoplay'])
  })

  it('resolves a goTo made from a sceneChange the options caused true', async () => {
    const { map } = await build()
    await until(map.story!.goTo('back'))
    await idle()
    let redirected: Promise<boolean> | null = null
    map.on('sceneChange', (e) => {
      if (e.trigger === 'options' && !redirected) redirected = map.story!.goTo('top')
    })
    await map.updateOptions({ story: { scenes: scenes().slice(0, 3) } })
    expect(redirected).not.toBeNull()
    expect(await until(redirected!)).toBe(true)
    await idle()
    expect(map.story!.id).toBe('top')
  })

  it('settles the goTo false when a sceneChange listener destroys the map', async () => {
    const { map } = await build()
    map.on('sceneChange', () => map.destroy())
    const asked = map.story!.goTo('ca-view')
    expect(await until(asked, 20)).toBe(false)
  })

  it('announces only the scene a sceneChangeEnd listener moved on to', async () => {
    const { map } = await build()
    const spoken: string[] = []
    const a11y = (map as unknown as { a11y: { announce(message: string): void } }).a11y
    const announce = a11y.announce.bind(a11y)
    a11y.announce = (message: string) => {
      spoken.push(message)
      announce(message)
    }
    let moved: Promise<boolean> | null = null
    map.on('sceneChangeEnd', (e) => {
      if (e.id === 'ca-view' && !moved) moved = map.story!.goTo('turn')
    })
    expect(await until(map.story!.goTo('ca-view'))).toBe(true)
    expect(await until(moved!)).toBe(true)
    await idle()
    expect(spoken).toEqual(['Scene 7 of 7'])
  })

  it('opens on `initial`', async () => {
    const { map } = await build({ initial: 'ca' })
    expect(map.story!.id).toBe('ca')
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
  })
})

describe('what is in flight when a newer scene arrives', () => {
  it('stops a camera flight and flies on from where it got to', async () => {
    const { map } = await build()
    const first = map.story!.goTo('ca-view')
    await pump(3)
    expect(map.camera!.animating).toBe(true)
    const midway = map.viewport.camera.k
    expect(midway).toBeGreaterThan(1)
    const second = map.story!.goTo('turn')
    expect(await until(second)).toBe(true)
    expect(await first).toBe(false)
    await idle()
    expect(snapshot(map)).toEqual(await oracle('turn'))
  })

  it('joins a drill already heading to the same level', async () => {
    const list: StoryScene[] = [
      { id: 'top' },
      { id: 'ca', drillPath: ['CA'] },
      { id: 'ca-sel', drillPath: ['CA'], selection: ['06001'] },
    ]
    const { map, release } = await build({}, { gate: { counties: true }, list })
    const drills: string[] = []
    map.on('drilldown', (e) => drills.push(e.key))
    const first = map.story!.goTo('ca')
    await pump(4)
    const second = map.story!.goTo('ca-sel')
    release()
    expect(await until(second)).toBe(true)
    expect(await first).toBe(false)
    await idle()
    expect(drills).toEqual(['CA'])
    expect(snapshot(map)).toEqual(await oracle('ca-sel', { list }))
  })

  it('aborts a drill heading elsewhere before it commits, with nothing emitted', async () => {
    const { map, release } = await build({}, { gate: { counties: true } })
    const levels: string[] = []
    map.on('drilldown', (e) => levels.push(`down:${e.key}`))
    map.on('drillup', (e) => levels.push(`up:${e.depth}`))
    const drilling = map.story!.goTo('ca')
    await pump(30)
    expect(map.drillPath).toEqual([])
    const back = map.story!.goTo('back')
    expect(await until(back)).toBe(true)
    expect(await drilling).toBe(false)
    release()
    await idle()
    expect(levels).toEqual([])
    expect(snapshot(map)).toEqual(await oracle('back'))
    expect(leftovers(map)).toEqual(CLEAN)
  })

  it('fast-forwards a committed drill still settling, and climbs back out', async () => {
    const { map } = await build()
    const levels: string[] = []
    map.on('drilldown', (e) => levels.push(`down:${e.key}`))
    map.on('drillup', (e) => levels.push(`up:${e.depth}`))
    const drilling = map.story!.goTo('ca')
    await when(() => levels.length > 0)
    // Committed, with its ripple, copy and camera move still running.
    const back = map.story!.goTo('top')
    expect(await until(back)).toBe(true)
    expect(await drilling).toBe(false)
    await idle()
    expect(levels).toEqual(['down:CA', 'up:0'])
    expect(snapshot(map)).toEqual(await oracle('top'))
    expect(leftovers(map)).toEqual(CLEAN)
  })

  it('stops a descent between its levels, at the level it reached', async () => {
    const { map, release } = await build({}, { gate: { tracts: true } })
    const levels: string[] = []
    map.on('drilldown', (e) => levels.push(`down:${e.key}`))
    map.on('drillup', (e) => levels.push(`up:${e.depth}`))
    const deep = map.story!.goTo('la')
    await when(() => map.drillPath.length === 1)
    const tx = map.story!.goTo('tx')
    release()
    expect(await until(tx)).toBe(true)
    expect(await deep).toBe(false)
    await idle()
    expect(levels).toEqual(['down:CA', 'up:0', 'down:TX'])
    expect(snapshot(map)).toEqual(await oracle('tx'))
  })

  it("draws a scene's series that a level change cut short left undrawn", async () => {
    const list: StoryScene[] = [
      { id: 'top' },
      { id: 'la', drillPath: ['CA', '06037'], series: [levelSeries(ids, 'Alt', ALT_ROWS)] },
      // The same series as the scene before, back on the top level.
      { id: 'alt-top', drillPath: [] },
    ]
    const { map, release } = await build({}, { gate: { counties: true }, list })
    const deep = map.story!.goTo('la')
    await pump(4)
    // Laid over the config for the level on its way, not drawn yet.
    expect(snapshot(map).series).toBe('Sales')
    const top = map.story!.goTo('alt-top')
    release()
    expect(await until(top)).toBe(true)
    expect(await deep).toBe(false)
    await idle()
    expect(snapshot(map).series).toBe('Alt')
    expect(snapshot(map)).toEqual(await oracle('alt-top', { list }))
  })

  it("brings a new level in already drawn in the scene's series", async () => {
    const { map } = await build()
    // What each level shows the moment it arrives, before anything could
    // redraw it, and every redraw of the series on the way.
    const arrivals: Record<string, string | null>[] = []
    map.on('drilldown', () => arrivals.push(snapshot(map).fills))
    let redraws = 0
    map.on('updated', () => redraws++)
    expect(await until(map.story!.goTo('la'))).toBe(true)
    await idle()
    const la = await oracle('la')
    expect(arrivals.at(-1)).toEqual(la.fills)
    expect(snapshot(map)).toEqual(la)
    // Laid over the config ahead of the levels, not redrawn after them.
    expect(redraws).toBe(0)
  })

  it('drops a reader click that drills during a story level change', async () => {
    const { map, release } = await build({}, { gate: { counties: true } })
    const drilling = map.story!.goTo('ca')
    await pump(2)
    expect(await map.drillTo('TX')).toBe(false)
    release()
    expect(await until(drilling)).toBe(true)
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
  })

  it('applies the scene again after the options change under it mid-apply', async () => {
    const { map, release } = await build({}, { gate: { counties: true } })
    const drilling = map.story!.goTo('ca')
    await pump(4)
    await map.updateOptions({ legend: { show: false } })
    release()
    expect(await until(drilling)).toBe(true)
    await idle()
    expect(snapshot(map)).toEqual(await oracle('ca', { extra: { legend: { show: false } } }))
  })

  it('resolves everything false and touches nothing once destroyed mid-apply', async () => {
    const { map, release } = await build({}, { gate: { counties: true } })
    const events = record(map)
    const drilling = map.story!.goTo('ca')
    await pump(4)
    const errors = vi.spyOn(console, 'error')
    map.destroy()
    expect(await drilling).toBe(false)
    release()
    await idle()
    expect(events).toEqual(['change:ca:api'])
    expect(errors).not.toHaveBeenCalled()
    expect(map.story).toBeNull()
  })
})

describe('the reader', () => {
  it('keeps a view the reader took mid-move, landing the rest of the scene inexactly', async () => {
    const { map } = await build()
    const events = record(map)
    const going = map.story!.goTo('ca-view')
    await pump(3)
    map.camera!.stop()
    map.camera!.panBy(25, 0)
    const taken = { ...map.viewport.camera }
    // The move resolves; the scene counts as landed, with the camera the reader's.
    expect(await until(going)).toBe(true)
    await idle()
    expect(events).toEqual(['change:ca-view:api', 'end:ca-view:inexact'])
    expect(map.viewport.camera).toEqual(taken)
    expect(map.story!.settled).toBe(false)
    // The rest of the scene landed all the same.
    expect(snapshot(map).annotations).toContain('ca-note')
  })

  it('stops a coasting pan before the next scene reads the camera', async () => {
    const { map } = await build()
    const stop = vi.spyOn(map.zoomPan!, 'stop')
    await until(map.story!.goTo('turn'))
    expect(stop).toHaveBeenCalled()
  })

  it('moves off the scene when the reader drills or selects, and the next scene corrects it', async () => {
    const { map } = await build()
    await until(map.story!.goTo('ca'))
    await idle()
    map.toggleSelection('06001')
    expect(map.story!.settled).toBe(false)
    await until(map.drillUp())
    await idle()
    await until(map.story!.goTo('la'))
    await idle()
    expect(snapshot(map)).toEqual(await oracle('la'))
  })
})

describe('motion', () => {
  it('cuts under reduced motion, landing on the same state', async () => {
    const { map } = await build()
    stubReducedMotion()
    expect(await framesFor(map.story!.goTo('ca'))).toBe(0)
    await idle()
    expect(snapshot(map)).toEqual(await oracle('ca'))
    expect(await framesFor(map.story!.goTo('ca-view'))).toBe(0)
  })

  it('cuts with animations off', async () => {
    const { map } = await build(
      {},
      { extra: { chart: { width: 400, height: 300, animations: { enabled: false } } } },
    )
    expect(await framesFor(map.story!.goTo('ca-view'))).toBe(0)
  })

  it('cuts in a hidden tab, where frames never come', async () => {
    const { map } = await build()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    expect(await framesFor(map.story!.goTo('tx'))).toBe(0)
    await idle()
    expect(snapshot(map)).toEqual(await oracle('tx'))
  })

  it('lands the whole scene as a cut for transition: jump', async () => {
    const { map } = await build()
    const levels: string[] = []
    map.on('drilldown', (e) => levels.push(e.key))
    expect(await framesFor(map.story!.goTo('ca', { transition: 'jump' }))).toBe(0)
    expect(levels).toEqual(['CA'])
    expect(map.element.querySelectorAll('.apexmaps-ghost').length).toBe(0)
  })

  it('animates a step to the next scene, and keeps a skip across several brisk', async () => {
    const { map } = await build({ duration: 1200, transition: 'ease' })
    const step = await framesFor(map.story!.goTo('ca-view'))
    expect(step).toBeGreaterThan(60)
    await until(map.story!.goTo('top'))
    await idle()
    // Five scenes away: the move is capped.
    const skip = await framesFor(map.story!.goTo('turn'))
    expect(skip).toBeGreaterThan(0)
    expect(skip).toBeLessThan(30)
  })

  it('cuts a turn of the sphere under the cheap motion budget, and still eases a pan', async () => {
    const { map } = await build()
    budget.cheap = true
    expect(await framesFor(map.story!.goTo('turn'))).toBe(0)
    expect(map.rotation).toEqual([30, 0, 0])
    await until(map.story!.goTo('top'))
    budget.cheap = false
    await until(map.story!.goTo('turn'))
    budget.cheap = true
    // Back from the turn to an unturned fit turns the sphere too.
    expect(await framesFor(map.story!.goTo('top'))).toBe(0)
    expect(await framesFor(map.story!.goTo('ca-view'))).toBeGreaterThan(0)
  })
})

describe('options, resize and removal', () => {
  it('keeps the reader on the same scene by id when the story changes, re-applying it as a cut', async () => {
    const { map } = await build()
    await until(map.story!.goTo('tx'))
    await idle()
    const events = record(map)
    const list = scenes()
    const reordered = [list[4], ...list.slice(0, 4), ...list.slice(5)]
    reordered[0] = { ...reordered[0], selection: ['48001'] }
    await map.updateOptions({ story: { scenes: reordered } })
    await idle()
    expect(events).toEqual([])
    expect(map.story!.index).toBe(0)
    expect(map.story!.id).toBe('tx')
    expect([...map.selection]).toEqual(['48001'])
  })

  it('moves to the nearest scene, as a change the options made, when the current one goes', async () => {
    const { map } = await build()
    await until(map.story!.goTo('turn'))
    await idle()
    const events = record(map)
    await map.updateOptions({ story: { scenes: scenes().slice(0, 3) } })
    await idle()
    expect(events).toEqual(['change:ca:options', 'end:ca'])
    expect(snapshot(map)).toEqual(await oracle('ca'))
  })

  it('puts the scene back after a map change resets the drill', async () => {
    const { map } = await build({ initial: 'ca' })
    // Off the scene first: a map change puts it back all the same.
    map.camera!.stop()
    map.camera!.panBy(20, 0)
    expect(map.story!.settled).toBe(false)
    const other = `${ids.states}-again`
    ApexMaps.registerMap(other, STATES as never, { keyField: 'abbr' } as never)
    await map.updateOptions({ geo: { map: other } })
    await idle()
    expect(map.mapId).not.toBe(other)
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
    expect(map.toSpec().geo?.map).toBe(other)
    expect(snapshot(map)).toEqual(
      await oracle('ca', { extra: { geo: { map: other, projection: 'equirectangular' } } }),
    )
  })

  it('puts the scene back after geometry passed as an object changes', async () => {
    registerLevels(ids)
    const geo = {
      map: STATES,
      keyField: 'abbr',
      projection: 'equirectangular',
    } as ApexMapsOptions['geo']
    const options = storyOptions(ids, { scenes: scenes(), initial: 'ca' }, { geo })
    const map = mount(options)
    await until(map.render())
    await idle()
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
    map.camera!.stop()
    map.camera!.panBy(20, 0)
    await map.updateOptions({ geo: { map: JSON.parse(JSON.stringify(STATES)) } })
    await idle()
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
    expect(map.story!.settled).toBe(true)
  })

  it('leaves a reader who panned away where they are on an unrelated update', async () => {
    const { map } = await build()
    await until(map.story!.goTo('ca-view'))
    await idle()
    map.camera!.stop()
    map.camera!.panBy(30, 0)
    const taken = { ...map.viewport.camera }
    await map.updateOptions({ tooltip: { enabled: false } })
    await idle()
    expect(map.viewport.camera).toEqual(taken)
  })

  it('frames a fitted scene again after a resize, unless the reader has moved it', async () => {
    const { map } = await build()
    await until(map.story!.goTo('ca-view'))
    await idle()
    await map.updateOptions({ chart: { width: 600, height: 300 } })
    await idle()
    expect(snapshot(map).camera).toEqual(
      (await oracle('ca-view', { extra: { chart: { width: 600, height: 300 } } })).camera,
    )

    map.camera!.stop()
    map.camera!.panBy(20, 0)
    const k = map.viewport.camera.k
    await map.updateOptions({ chart: { width: 500, height: 300 } })
    await idle()
    expect(snapshot(map).camera).not.toEqual(
      (await oracle('ca-view', { extra: { chart: { width: 500, height: 300 } } })).camera,
    )
    expect(map.viewport.camera.k).toBeCloseTo(k, 6)
  })

  it('follows a responsive rule that swaps the scenes, keeping the scene by id', async () => {
    const { map } = await build(
      {},
      {
        extra: {
          chart: { width: 600, height: 300 },
          responsive: [
            {
              breakpoint: 500,
              options: { story: { scenes: [{ id: 'top' }, { id: 'tx', drillPath: ['TX'] }] } },
            },
          ],
        },
      },
    )
    await until(map.story!.goTo('tx'))
    await idle()
    expect(map.story!.count).toBe(7)
    await map.updateOptions({ chart: { width: 450, height: 300 } })
    await idle()
    expect(map.story!.count).toBe(2)
    expect(map.story!.index).toBe(1)
    expect(map.story!.id).toBe('tx')
    // The narrow list's scene: the default view rather than the wide one's zoom.
    expect(snapshot(map).camera).toEqual({ k: 1, x: 0, y: 0 })
  })

  it('frames a fitted scene again when the container alone resizes', async () => {
    registerLevels(ids)
    let width = 600
    const el = document.createElement('div')
    el.getBoundingClientRect = () =>
      ({
        width,
        height: 300,
        top: 0,
        left: 0,
        right: width,
        bottom: 300,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect
    document.body.appendChild(el)
    const map = new ApexMaps(
      el,
      storyOptions(ids, { scenes: scenes() }, { chart: { width: '100%', height: 300 } }),
    )
    maps.push(map)
    await until(map.render())
    await until(map.story!.goTo('ca-view'))
    await idle()
    width = 450
    ;(map as unknown as { _relayout(): void })._relayout()
    await idle()
    expect(snapshot(map).camera).toEqual(
      (await oracle('ca-view', { extra: { chart: { width: 450, height: 300 } } })).camera,
    )
    expect(map.story!.settled).toBe(true)
  })

  it('follows the responsive scenes when the container alone resizes', async () => {
    registerLevels(ids)
    let width = 600
    const el = document.createElement('div')
    el.getBoundingClientRect = () =>
      ({
        width,
        height: 300,
        top: 0,
        left: 0,
        right: width,
        bottom: 300,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect
    document.body.appendChild(el)
    const options = storyOptions(
      ids,
      { scenes: scenes() },
      {
        chart: { width: '100%', height: 300 },
        responsive: [
          {
            breakpoint: 500,
            options: { story: { scenes: [{ id: 'top' }, { id: 'tx', drillPath: ['TX'] }] } },
          },
        ],
      },
    )
    const map = new ApexMaps(el, options)
    maps.push(map)
    await until(map.render())
    await idle()
    expect(map.story!.count).toBe(7)
    await until(map.story!.goTo('tx'))
    await idle()
    width = 450
    ;(map as unknown as { _relayout(): void })._relayout()
    await idle()
    expect(map.story!.count).toBe(2)
    expect(map.story!.id).toBe('tx')
    expect(snapshot(map).camera).toEqual({ k: 1, x: 0, y: 0 })
  })

  it('takes the story off the map when it is removed, leaving the view, drill and selection', async () => {
    const { map } = await build()
    await until(map.story!.goTo('la'))
    await idle()
    map.setSelection(['T1'])
    expect(snapshot(map).series).toBe('Alt')
    await map.updateOptions({ story: undefined })
    await idle()
    expect(map.story).toBeNull()
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA', '06037'])
    expect([...map.selection]).toEqual(['T1'])
    // The page's own series again, and every annotation shows.
    expect(snapshot(map).series).toBe('Sales')
    expect(map.toSpec().story).toEqual({ scenes: [] })
    expect(description(map)).not.toContain('Scene')
    await until(map.drillUp(Infinity))
    await idle()
    expect(snapshot(map).annotations).toEqual(['ca-note', 'static'])
  })

  it('adds a story through the options, opening it at once', async () => {
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: [] }))
    await until(map.render())
    const events = record(map)
    await map.updateOptions({ story: { scenes: scenes(), initial: 'ca' } })
    await idle()
    expect(map.story!.id).toBe('ca')
    expect(events).toEqual(['change:ca:start', 'end:ca'])
  })

  it('warns when new data reaches only the scenes that draw the configured series', async () => {
    const { map } = await build()
    await until(map.story!.goTo('la'))
    await idle()
    map.updateSeries([levelSeries(ids, 'Newer')])
    expect(map.warnings).toContain(
      'the current story scene sets series, so this update applies to the scenes that do not.',
    )
    expect(snapshot(map).series).toBe('Alt')
    await until(map.story!.goTo('back'))
    await idle()
    expect(snapshot(map).series).toBe('Newer')
  })

  it('saves a spec mid-story that rebuilds to the same scene', async () => {
    const list: StoryScene[] = [
      { id: 'top' },
      { id: 'ca', drillPath: ['CA'], selection: ['06037'], view: { fit: ['06037'] } },
    ]
    registerLevels(ids)
    const options = storyOptions(ids, { scenes: list } as StoryOptions, {
      series: [
        {
          type: 'choropleth',
          name: 'Sales',
          joinBy: { data: 'key' },
          data: ROWS,
          drilldown: { map: ids.counties },
        } as Series,
      ],
    })
    const map = mount(options)
    await until(map.render())
    await until(map.story!.goTo('ca'))
    await idle()
    const spec = map.toSpec()
    expect(spec.geo?.map).toBe(ids.states)
    const copy = mount({
      ...spec,
      story: { ...spec.story!, initial: map.story!.id },
    } as ApexMapsOptions)
    await until(copy.render())
    await idle()
    expect(snapshot(copy)).toEqual(snapshot(map))
  })
})

describe('what the map says', () => {
  it('describes the scene ahead of the map, and announces a scene asked for by the API', async () => {
    const { map } = await build()
    // The opening scene is described, not announced.
    expect(description(map)).toMatch(/^Scene 1 of 7: Everything\. /)
    expect(liveRegion(map)).toBe('')
    await until(map.story!.goTo('ca-view'))
    expect(liveRegion(map)).toBe('Scene 2 of 7: California')
    expect(description(map)).toMatch(/^Scene 2 of 7: California\. /)
    // A level change folds the level into the one announcement.
    await until(map.story!.goTo('ca'))
    expect(liveRegion(map)).toMatch(/^Scene 3 of 7\. Showing 3 areas in California\./)
    // The map's own name is kept.
    const label = map.element.querySelector('svg')?.getAttribute('aria-label')
    expect(label).not.toContain('Scene')
  })

  it('takes its words from the locale', async () => {
    const { map } = await build(
      {},
      { extra: { locale: { story: { sceneLabelled: 'Escena {index}/{count}: {label}' } } } },
    )
    await until(map.story!.goTo('ca-view'))
    expect(liveRegion(map)).toBe('Escena 2/7: California')
  })

  it('adds a scene description after its name', async () => {
    const list: StoryScene[] = [
      { id: 'a', label: 'One', description: 'The first look' },
      { id: 'b' },
    ]
    const { map } = await build({}, { list })
    expect(description(map)).toMatch(/^Scene 1 of 2: One\. The first look\. /)
    await until(map.story!.goTo('b'))
    expect(description(map)).toMatch(/^Scene 2 of 2\. /)
  })

  it('reports the story warnings in the diagnostics', async () => {
    const { map } = await build(
      {},
      { list: [{ id: 'a', select: ['CA'] } as unknown as StoryScene] },
    )
    expect(map.warnings).toContain(
      'story scene "a": select is not a scene key. Did you mean selection?',
    )
  })

  it('keeps the story warnings after a scene redraws the series', async () => {
    const list = [
      { id: 'a', select: ['CA'] },
      { id: 'b', series: [levelSeries(ids, 'Alt', ALT_ROWS)] },
    ] as unknown as StoryScene[]
    const { map } = await build({}, { list })
    await until(map.story!.goTo('b'))
    await idle()
    expect(snapshot(map).series).toBe('Alt')
    expect(map.warnings).toContain(
      'story scene "a": select is not a scene key. Did you mean selection?',
    )
  })

  it('keeps the story warnings after a scene changes level', async () => {
    const list = [
      { id: 'a', select: ['CA'] },
      { id: 'b', drillPath: ['CA'] },
    ] as unknown as StoryScene[]
    const { map } = await build({}, { list })
    await until(map.story!.goTo('b'))
    await idle()
    expect(map.drillPath.map((level) => level.key)).toEqual(['CA'])
    expect(map.warnings).toContain(
      'story scene "a": select is not a scene key. Did you mean selection?',
    )
  })

  it('notes a fit key missing from the level, and opens the level instead', async () => {
    const list: StoryScene[] = [{ id: 'a' }, { id: 'b', view: { fit: ['NOPE'] } }]
    const { map } = await build({}, { list })
    await until(map.story!.goTo('b'))
    await idle()
    expect(map.warnings).toContain('story scene "b": fit names "NOPE", not on the level on screen.')
    expect(snapshot(map).camera).toEqual({ k: 1, x: 0, y: 0 })
  })
})

describe('playback', () => {
  it('holds each scene for its dwell once landed, and stops at the end', async () => {
    const list: StoryScene[] = [{ id: 'a' }, { id: 'b', dwell: 100 }, { id: 'c' }]
    // Playback started by hand: the dwell is timed, but nothing starts it on its own.
    const { map } = await build(
      { autoplay: { enabled: false, dwell: 300 }, transition: 'jump' },
      { list },
    )
    const changes: string[] = []
    map.on('autoplayChange', (e) => changes.push(`${e.playing}:${e.reason}`))
    const events = record(map)
    expect(map.story!.playing).toBe(false)
    map.story!.play()
    expect(map.story!.playing).toBe(true)
    await pump(18)
    expect(map.story!.id).toBe('a')
    await pump(2)
    expect(map.story!.id).toBe('b')
    await pump(8)
    expect(map.story!.id).toBe('c')
    await pump(20)
    expect(map.story!.playing).toBe(false)
    expect(changes).toEqual(['true:api', 'false:end'])
    expect(events).toEqual(['change:b:autoplay', 'end:b', 'change:c:autoplay', 'end:c'])
    // Playing again from the end starts over.
    map.story!.play()
    await pump(2)
    expect(map.story!.id).toBe('a')
    map.story!.pause()
    await pump(40)
    expect(map.story!.id).toBe('a')
    expect(changes.slice(-2)).toEqual(['true:api', 'false:api'])
  })

  it('loops when the story loops', async () => {
    const list: StoryScene[] = [{ id: 'a' }, { id: 'b' }]
    const { map } = await build(
      { autoplay: { enabled: false, dwell: 100 }, loop: true, transition: 'jump' },
      { list },
    )
    map.story!.play()
    await pump(8)
    expect(map.story!.id).toBe('b')
    await pump(8)
    expect(map.story!.id).toBe('a')
    expect(map.story!.playing).toBe(true)
  })
})

describe('the entrance', () => {
  const held = (map: ApexMaps) => map.element.classList.contains('apexmaps--story-hold')
  const entering = (map: ApexMaps) => map.element.classList.contains('apexmaps--enter')

  it('holds the marks until the opening scene lands, then fades them in', async () => {
    const release = registerLevels(ids, { counties: true })
    const map = mount(storyOptions(ids, { scenes: scenes(), initial: 'ca' }))
    await until(map.render())
    await pump(3)
    expect(held(map)).toBe(true)
    expect(entering(map)).toBe(false)
    release()
    await when(() => map.story!.settled)
    await flush()
    expect(held(map)).toBe(false)
    expect(entering(map)).toBe(true)
  })

  it('shows the marks after the cap while the opening scene is still loading', async () => {
    registerLevels(ids, { counties: true })
    const map = mount(storyOptions(ids, { scenes: scenes(), initial: 'ca' }))
    await until(map.render())
    await pump(Math.ceil(1500 / 16) + 1)
    expect(map.story!.settled).toBe(false)
    expect(held(map)).toBe(false)
    expect(entering(map)).toBe(true)
  })

  it('fades in at once when the opening scene has nothing to load', async () => {
    registerLevels(ids)
    const map = mount(storyOptions(ids, { scenes: scenes() }))
    await until(map.render())
    await flush()
    expect(held(map)).toBe(false)
    expect(entering(map)).toBe(true)
  })

  it('takes no entrance where the page named a dashboard', async () => {
    registerLevels(ids)
    const map = mount(
      storyOptions(
        ids,
        { scenes: scenes() },
        { chart: { width: 400, height: 300, context: 'dashboard' } },
      ),
    )
    await until(map.render())
    await flush()
    expect(held(map)).toBe(false)
    expect(entering(map)).toBe(false)
  })
})

// --- layouts, on the real packs ------------------------------------------------

const GEO_DIR = resolve(process.cwd(), 'geo')
const hasPacks =
  existsSync(resolve(GEO_DIR, 'us-states-hex.json')) &&
  existsSync(resolve(GEO_DIR, 'us-states-10m.json'))
const readPack = (file: string) => JSON.parse(readFileSync(resolve(GEO_DIR, file), 'utf8'))

describe.skipIf(!hasPacks)('scene layouts', () => {
  let releaseHex: (() => void) | null = null
  let hexRequests = 0
  let gateHex = false

  const layoutScenes = (): StoryScene[] => [
    { id: 'geo', selection: ['TX'] },
    { id: 'hex', layout: 'hex' },
    { id: 'ca', layout: 'none', drillPath: ['CA'] },
    { id: 'hex-sel', layout: 'hex', drillPath: [], selection: ['CA'], view: { fit: ['CA'] } },
  ]

  beforeEach(() => {
    hexRequests = 0
    releaseHex = null
    gateHex = false
    installCatalogue()
    setGeoSource((file) => {
      if (file !== 'us-states-hex.json' || !gateHex) return Promise.resolve(readPack(file))
      hexRequests++
      return new Promise((done) => (releaseHex = () => done(readPack(file))))
    })
  })

  afterEach(() => {
    setGeoSource(DEFAULT_GEO_SOURCE)
    _resetGeoLoads()
    _resetRegistry()
    installCatalogue()
  })

  function usOptions(story: Partial<StoryOptions> = {}): ApexMapsOptions {
    ApexMaps.registerMap(ids.counties, COUNTIES as never, { keyField: 'fips' } as never)
    return {
      chart: { width: 400, height: 300 },
      geo: { map: 'us' },
      debug: { enabled: false },
      series: [
        { name: 'Sales', joinBy: { data: 'key' }, data: ROWS, drilldown: { map: ids.counties } },
      ],
      story: { scenes: layoutScenes(), ...story },
    } as ApexMapsOptions
  }

  async function buildUs(story: Partial<StoryOptions> = {}) {
    const map = mount(usOptions(story))
    await until(map.render())
    await idle()
    return map
  }

  async function usOracle(scene: string) {
    const map = mount(usOptions({ initial: scene }))
    await until(map.render())
    await idle()
    return snapshot(map)
  }

  it('lands each layout scene as a cold map opened on it, leaving the options alone', async () => {
    const map = await buildUs()
    const options = JSON.stringify(map.userOptions)
    for (const id of ['hex', 'ca', 'hex-sel', 'geo', 'ca', 'hex']) {
      expect(await until(map.story!.goTo(id)), id).toBe(true)
      await idle()
      expect(snapshot(map), id).toEqual(await usOracle(id))
      expect(leftovers(map), id).toEqual(CLEAN)
    }
    expect(map.mapId).toBe('us/states@hex')
    expect(map.toSpec().geo?.layout ?? null).toBeNull()
    expect(map.toSpec().geo?.map).toBe('us')
    // Back at the top, the options are as the page passed them: no scene wrote there.
    expect(JSON.stringify(map.userOptions)).toBe(options)
  })

  it('reverses a layout still loading, and the stale one never moves the camera', async () => {
    const map = await buildUs()
    gateHex = true
    const hex = map.story!.goTo('hex')
    await pump(2)
    const back = map.story!.goTo('geo')
    expect(await until(back)).toBe(true)
    await idle()
    const camera = { ...map.viewport.camera }
    releaseHex!()
    expect(await until(hex)).toBe(false)
    await idle()
    expect(map.mapMeta?.layout).toBeUndefined()
    expect(map.viewport.camera).toEqual(camera)
    expect(snapshot(map)).toEqual(await usOracle('geo'))
  })

  it('waits for a layout already on its way to the same one', async () => {
    const map = await buildUs()
    gateHex = true
    const hex = map.story!.goTo('hex')
    await pump(2)
    const sel = map.story!.goTo('hex-sel')
    // Long enough for a move measured against the old geometry to be under way.
    await pump(5)
    releaseHex!()
    expect(await until(sel)).toBe(true)
    expect(await hex).toBe(false)
    await idle()
    expect(hexRequests).toBe(1)
    expect(snapshot(map)).toEqual(await usOracle('hex-sel'))
  })

  it('lands a morph still running when the next scene arrives', async () => {
    const map = await buildUs()
    void map.story!.goTo('hex')
    await when(() => map.element.classList.contains('apexmaps--morphing'))
    const ca = map.story!.goTo('ca')
    expect(await until(ca)).toBe(true)
    await idle()
    expect(snapshot(map)).toEqual(await usOracle('ca'))
    expect(leftovers(map)).toEqual(CLEAN)
  })
})
