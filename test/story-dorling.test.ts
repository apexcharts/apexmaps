// @vitest-environment jsdom
/**
 * Story scenes that draw a Dorling layout.
 *
 * A Dorling layout is computed from the boundaries after they load, so the map
 * it is drawn from is the map itself, and a scene layout can be an options
 * object as well as a name. Both are easy to lose on the way through the story
 * engine: a scene whose layout is checked by "does this swap the map for
 * another pack" is dropped, and a layout compared with `===` reads as changed
 * on every update, because the options merge copies an object layout.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import ApexMaps from '../src/ApexMaps'
import { layoutKind } from '../src/core/Layout'
import { ringsOf } from '../src/renderers/LayoutMorph'
import type { PremiumFeature } from '../src/core/premium'
import type { ApexMapsOptions, StoryOptions, StoryScene } from '../src/types'
import {
  CLEAN,
  freshIds,
  idle,
  installFrames,
  leftovers,
  pump,
  registerLevels,
  snapshot,
  storyOptions,
  uninstallFrames,
  until,
  type Ids,
} from './story-harness'

let ids: Ids
let maps: ApexMaps[] = []

function scenes(): StoryScene[] {
  return [
    { id: 'geo', label: 'Boundaries' },
    { id: 'circles', label: 'Circles', layout: 'dorling' },
    { id: 'back', label: 'Boundaries again', layout: null },
    { id: 'gap', label: 'Wider gap', layout: { type: 'dorling', gap: 2 } },
    { id: 'plain', layout: 'none' },
    { id: 'ca-circles', layout: 'dorling', drillPath: ['CA'] },
    { id: 'top-gap', layout: { type: 'dorling', gap: 2 }, drillPath: [] },
    { id: 'ca-gap', layout: { type: 'dorling', gap: 3 }, drillPath: ['CA'] },
  ]
}

function mount(options: ApexMapsOptions): ApexMaps {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const map = new ApexMaps(el, options)
  maps.push(map)
  return map
}

async function build(story: Partial<StoryOptions> = {}): Promise<ApexMaps> {
  const map = mount(storyOptions(ids, { scenes: scenes(), ...story }))
  await until(map.render())
  await idle()
  return map
}

/** A cold map opened on `scene`: what any route to that scene has to land on. */
async function oracle(scene: string) {
  const map = await build({ initial: scene })
  return snapshot(map)
}

const featurePaths = (map: ApexMaps) => [
  ...map.element.querySelectorAll<SVGPathElement>('path.apexmaps-feature'),
]

/** Whether a path is one of the layout's 48-sided circles. */
const isCircle = (d: string | null) =>
  !!d && ringsOf(d)?.length === 1 && ringsOf(d)![0].length >= 48

function drawsCircles(map: ApexMaps): boolean {
  const paths = featurePaths(map)
  return paths.length > 0 && paths.every((p) => isCircle(p.getAttribute('d')))
}

function drawsBoundaries(map: ApexMaps): boolean {
  const paths = featurePaths(map)
  return paths.length > 0 && paths.every((p) => !isCircle(p.getAttribute('d')))
}

const internals = (map: ApexMaps) =>
  map as unknown as {
    _dorling: { gap: number } | null
    _drawsDorling(): boolean
    _configPremium(): PremiumFeature[]
    _storyResolution(): {
      states: { id: string; effectiveLayout: unknown }[]
      warnings: string[]
    }
  }

const kindOf = (map: ApexMaps) =>
  (map.mapMeta?.layout as { kind?: string } | undefined)?.kind ?? null

beforeEach(() => {
  installFrames()
  ids = freshIds('storyDorling')
  registerLevels(ids)
})

afterEach(() => {
  for (const map of maps) map.destroy()
  for (const map of maps) map.element.remove()
  maps = []
  uninstallFrames()
})

describe('a story scene with a Dorling layout', () => {
  it('keeps every Dorling scene, by name and by options, with no warning', async () => {
    const map = await build()
    const { states, warnings } = internals(map)._storyResolution()
    expect(states.map((s) => s.id)).toEqual(scenes().map((s) => s.id))
    expect(states.map((s) => layoutKind(s.effectiveLayout))).toEqual([
      null,
      'dorling',
      null,
      'dorling',
      null,
      'dorling',
      'dorling',
      'dorling',
    ])
    expect(states[3].effectiveLayout).toEqual({ type: 'dorling', gap: 2 })
    expect(warnings.filter((w) => /layout/.test(w))).toEqual([])
  })

  it('plays a Dorling scene as circles and returns to the boundaries on the next', async () => {
    const map = await build()
    expect(drawsBoundaries(map)).toBe(true)

    expect(await until(map.story!.goTo('circles'))).toBe(true)
    await idle()
    expect(drawsCircles(map)).toBe(true)
    expect(kindOf(map)).toBe('dorling')
    expect(internals(map)._drawsDorling()).toBe(true)
    expect(leftovers(map)).toEqual(CLEAN)

    expect(await until(map.story!.goTo('back'))).toBe(true)
    await idle()
    expect(drawsBoundaries(map)).toBe(true)
    expect(map.mapMeta?.layout).toBeUndefined()
    expect(internals(map)._dorling).toBeNull()
    expect(leftovers(map)).toEqual(CLEAN)
  })

  it('plays a Dorling scene written as options, with its own gap', async () => {
    const map = await build()
    expect(await until(map.story!.goTo('gap'))).toBe(true)
    await idle()
    expect(drawsCircles(map)).toBe(true)
    expect(internals(map)._dorling?.gap).toBe(2)
    expect(snapshot(map)).toEqual(await oracle('gap'))

    expect(await until(map.story!.goTo('plain'))).toBe(true)
    await idle()
    expect(drawsBoundaries(map)).toBe(true)
    expect(map.mapMeta?.layout).toBeUndefined()
    expect(snapshot(map)).toEqual(await oracle('plain'))
  })

  it('takes a scene whose Dorling options match the config as already landed', async () => {
    const map = await build()
    expect(await until(map.story!.goTo('gap'))).toBe(true)
    await idle()
    const before = featurePaths(map).map((p) => p.getAttribute('d'))
    // A page update copies the options, object layouts in the scenes included.
    await until(map.updateOptions({ legend: { show: false } }))
    await idle()
    expect(map.story!.index).toBe(3)
    expect(drawsCircles(map)).toBe(true)
    expect(featurePaths(map).map((p) => p.getAttribute('d'))).toEqual(before)
    expect(leftovers(map)).toEqual(CLEAN)
  })

  it('keeps a drilled Dorling scene in place when the story is resolved afresh', async () => {
    const map = await build()
    expect(await until(map.story!.goTo('ca-gap'))).toBe(true)
    await idle()
    const dorling = internals(map)._dorling
    let climbs = 0
    map.on('drillup', () => climbs++)
    // A new scene list resolves every scene again, into new layout objects
    // that are equal to the ones on screen but not the same objects.
    await until(
      map.updateOptions({ story: { scenes: [...scenes(), { id: 'extra' }] } } as ApexMapsOptions),
    )
    await idle()
    expect(map.story!.index).toBe(7)
    expect(climbs).toBe(0)
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
    expect(internals(map)._dorling).toBe(dorling)
    expect(drawsCircles(map)).toBe(true)
    expect(leftovers(map)).toEqual(CLEAN)
  })

  it('draws a drilled level as circles too, and climbs back to the top layout', async () => {
    const map = await build()
    expect(await until(map.story!.goTo('ca-circles'))).toBe(true)
    await idle()
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
    expect(drawsCircles(map)).toBe(true)
    expect(snapshot(map)).toEqual(await oracle('ca-circles'))

    expect(await until(map.story!.goTo('top-gap'))).toBe(true)
    await idle()
    expect(map.drillPath).toEqual([])
    expect(drawsCircles(map)).toBe(true)
    expect(internals(map)._dorling?.gap).toBe(2)
    expect(snapshot(map)).toEqual(await oracle('top-gap'))
  })

  it('ends consistent after going back and forth, awaited and interrupted', async () => {
    const map = await build()
    const route = [
      'circles',
      'back',
      'gap',
      'circles',
      'ca-circles',
      'ca-gap',
      'plain',
      'gap',
      'geo',
    ]

    for (const id of route) {
      expect(await until(map.story!.goTo(id)), id).toBe(true)
      await idle()
      expect(snapshot(map), id).toEqual(await oracle(id))
      expect(leftovers(map), id).toEqual(CLEAN)
      expect(kindOf(map) === 'dorling', id).toBe(drawsCircles(map))
    }

    // Now each request cuts the last one short, two frames in.
    for (const last of ['gap', 'back', 'ca-circles', 'ca-gap', 'circles']) {
      const superseded: Promise<boolean>[] = []
      for (const id of route) {
        superseded.push(map.story!.goTo(id))
        await pump(2)
      }
      expect(await until(map.story!.goTo(last)), last).toBe(true)
      await idle()
      // Every request cut short still settles, one way or the other.
      for (const result of await Promise.all(superseded)) expect(typeof result).toBe('boolean')
      expect(snapshot(map), last).toEqual(await oracle(last))
      expect(leftovers(map), last).toEqual(CLEAN)
      expect(kindOf(map) === 'dorling', last).toBe(drawsCircles(map))
      expect(internals(map)._drawsDorling(), last).toBe(kindOf(map) === 'dorling')
    }
  })

  it("serialises the page's own options after a Dorling scene", async () => {
    const map = await build()
    const spec = JSON.stringify(map.toSpec())
    for (const id of ['circles', 'gap', 'ca-circles']) {
      expect(await until(map.story!.goTo(id))).toBe(true)
      await idle()
      const saved = map.toSpec()
      expect(saved.geo?.layout ?? null, id).toBeNull()
      expect(saved.geo?.map, id).toBe(ids.states)
      expect(JSON.stringify(saved), id).toBe(spec)
    }
  })
})

describe('the premium gate for a Dorling scene', () => {
  const gates = (story: StoryOptions) => {
    const map = mount(storyOptions(ids, story))
    return internals(map)._configPremium()
  }

  it('counts gridLayout for a scene that draws a Dorling layout, by name or by options', () => {
    expect(gates({ scenes: [{ id: 'a' }, { id: 'b', layout: 'dorling' }] })).toContain('gridLayout')
    expect(
      gates({ scenes: [{ id: 'a' }, { id: 'b', layout: { type: 'dorling', gap: 2 } }] }),
    ).toContain('gridLayout')
  })

  it('does not count gridLayout for a story that never leaves the boundaries', () => {
    const used = gates({ scenes: [{ id: 'a' }, { id: 'b', layout: 'none' }] })
    expect(used).toContain('story')
    expect(used).not.toContain('gridLayout')
  })
})
