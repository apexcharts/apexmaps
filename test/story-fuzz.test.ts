// @vitest-environment jsdom
/**
 * Seeded fuzz over the story scheduler.
 *
 * Each seed drives a map through a random sequence of the things that happen
 * to a story in the wild: bursts of scene requests within one task (a fast
 * scroll), requests across frames (a reversal mid drill), child levels that
 * arrive late, a reader who pans, drills, selects or has new data pushed
 * under them, and a page that answers a scene event by asking for another
 * scene from inside the listener. Then one last request, and the map is left
 * to settle.
 *
 * Whatever happened before, the settled map has to equal a fresh map opened on
 * that scene (invariant 1 of the design), with nothing left over from the
 * changes that were cut short (3, 4), no level event off the last request's
 * route (2), one true promise per request that landed and false for every one
 * replaced (5), and every `sceneChange` closed by exactly one `sceneChangeEnd`
 * or another `sceneChange` (8). Repeats within a burst cover invariant 6.
 *
 * A third of the seeds run on a globe, where a place or a fit turns the
 * sphere, so the rotation has to land exactly too.
 *
 * The PRNG is a few lines here so a failing seed replays exactly: the seed is
 * in the failure message.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import ApexMaps from '../src/ApexMaps'
import type { ApexMapsOptions, Series, StoryOptions, StoryScene } from '../src/types'
import {
  ALT_ROWS,
  CLEAN,
  ROWS,
  flush,
  freshIds,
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
  type Ids,
} from './story-harness'

const SEEDS = 200

/** mulberry32: small, fast, and good enough to spread the operations. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The configured series, as `updateSeries` replaces them, by version. */
const BASES = [
  ROWS,
  ROWS.map((row) => ({ key: row.key, value: row.value * 3 })),
  ROWS.map((row, i) => ({ key: row.key, value: (i * 13) % 50 })),
]

function scenes(ids: Ids): StoryScene[] {
  return [
    { id: 'top' },
    { id: 'ca-view', view: { fit: ['CA'] }, annotations: ['ca-note'] },
    { id: 'ca', drillPath: ['CA'], selection: ['06037'] },
    { id: 'la', drillPath: ['CA', '06037'], series: [levelSeries(ids, 'Alt', ALT_ROWS)] },
    { id: 'tx', drillPath: ['TX'], view: { center: [16, 6], zoom: 2 } },
    { id: 'back', drillPath: [], selection: ['TX'], series: null, annotations: [] },
    { id: 'turn', view: { rotate: [30, 0], zoom: 1.5 }, annotations: ['ca-note'] },
    { id: 'dallas', drillPath: ['TX'], view: { fit: ['48113'] }, selection: ['48113'] },
  ]
}

const SCENE_COUNT = 8

let maps: ApexMaps[] = []
const oracles = new Map<string, ReturnType<typeof snapshot>>()

function mount(options: ApexMapsOptions): ApexMaps {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const map = new ApexMaps(el, options)
  maps.push(map)
  return map
}

function base(ids: Ids, version: number): Series {
  return levelSeries(ids, `Sales ${version}`, BASES[version])
}

/** A fresh map opened on `target` with the same configured series. Memoised: it is deterministic. */
async function oracle(ids: Ids, target: number, version: number, projection: string) {
  const key = `${target}|${version}|${projection}`
  const known = oracles.get(key)
  if (known) return known
  const map = mount(
    storyOptions(ids, { scenes: scenes(ids), initial: target } as StoryOptions, {
      series: [base(ids, version)],
      geo: { map: ids.states, projection } as ApexMapsOptions['geo'],
    }),
  )
  await until(map.render())
  await idle()
  const shot = snapshot(map)
  oracles.set(key, shot)
  return shot
}

const isPrefix = (a: readonly string[], b: readonly string[]) => a.every((key, i) => b[i] === key)

async function runSeed(seed: number): Promise<void> {
  const random = prng(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]
  const ids = freshIds(`fuzz${seed}-`)
  const release = registerLevels(ids, { counties: random() < 0.7, tracts: random() < 0.7 })
  let version = 0
  // Every third seed on a globe, where a place or a fit turns the sphere.
  const projection = seed % 3 === 0 ? 'orthographic' : 'equirectangular'
  const map = mount(
    storyOptions(ids, { scenes: scenes(ids) } as StoryOptions, {
      series: [base(ids, 0)],
      geo: { map: ids.states, projection } as ApexMapsOptions['geo'],
    }),
  )

  // The scene events, and when each request's promise settled, in one log.
  const log: string[] = []
  map.on('sceneChange', (e) => log.push(`change:${e.index}`))
  map.on('sceneChangeEnd', (e) => log.push(`end:${e.index}`))
  const requests: { index: number; silent: boolean; at: number; result?: boolean }[] = []
  const levelEvents: { kind: 'down' | 'up'; trail: string[]; at: number }[] = []
  map.on('drilldown', () =>
    levelEvents.push({ kind: 'down', trail: map.drillPath.map((l) => l.key), at: log.length }),
  )
  map.on('drillup', () =>
    levelEvents.push({ kind: 'up', trail: map.drillPath.map((l) => l.key), at: log.length }),
  )

  await until(map.render())
  const story = map.story!

  const request = (index: number) => {
    const changes = log.length
    const record = { index, silent: false, at: changes, result: undefined as boolean | undefined }
    const promise = story.goTo(index, random() < 0.1 ? { transition: 'jump' } : {})
    record.silent = log.length === changes
    record.at = log.length
    requests.push(record)
    void promise.then((landed) => {
      record.result = landed
      log.push(`settled:${requests.indexOf(record)}:${landed}`)
    })
    return promise
  }

  // A page that answers a scene event by asking for another scene: the next
  // `sceneChange` or `sceneChangeEnd` after it is armed redirects the story,
  // once. Registered after the log, so the log hears each event first.
  let redirect: { event: 'sceneChange' | 'sceneChangeEnd'; index: number } | null = null
  const redirectOn = (event: 'sceneChange' | 'sceneChangeEnd') => () => {
    if (redirect?.event !== event) return
    const { index } = redirect
    redirect = null
    void request(index)
  }
  map.on('sceneChange', redirectOn('sceneChange'))
  map.on('sceneChangeEnd', redirectOn('sceneChangeEnd'))

  const steps = 4 + Math.floor(random() * 10)
  for (let step = 0; step < steps; step++) {
    const roll = random()
    if (roll < 0.34) {
      // A burst: several requests in one task, repeats included.
      const burst = random() < 0.35 ? 2 + Math.floor(random() * 3) : 1
      for (let i = 0; i < burst; i++) void request(Math.floor(random() * SCENE_COUNT))
    } else if (roll < 0.52) {
      await pump(Math.floor(random() * 30))
    } else if (roll < 0.58) {
      redirect = {
        event: random() < 0.6 ? 'sceneChange' : 'sceneChangeEnd',
        index: Math.floor(random() * SCENE_COUNT),
      }
    } else if (roll < 0.63) {
      await flush()
    } else if (roll < 0.7) {
      release()
    } else if (roll < 0.78) {
      // A reader's gesture stops the camera before it moves it.
      map.camera?.stop()
      map.camera?.panBy(random() * 60 - 30, random() * 40 - 20)
    } else if (roll < 0.86) {
      const keys = map.geo?.features.map((f) => f.key) ?? []
      if (keys.length) void map.drillTo(pick(keys))
    } else if (roll < 0.93) {
      const keys = map.geo?.features.map((f) => f.key) ?? []
      if (keys.length) map.toggleSelection(pick(keys))
    } else {
      version = (version + 1) % BASES.length
      map.updateSeries([base(ids, version)])
    }
  }

  // The last request, with everything left to arrive, and nothing left armed
  // to redirect it.
  redirect = null
  const target = Math.floor(random() * SCENE_COUNT)
  const trailAtRequest = map.drillPath.map((l) => l.key)
  const eventsBefore = levelEvents.length
  const final = request(target)
  release()
  expect(await until(final), `seed ${seed}: the last request lands`).toBe(true)
  await idle()
  await flush()

  const where = `seed ${seed} (${projection}), scene ${target}, log ${log.join(' ')}`

  // 1: path independence.
  expect(snapshot(map), where).toEqual(await oracle(ids, target, version, projection))
  expect(story.index, where).toBe(target)
  expect(story.settled, where).toBe(true)

  // 3 and 4: nothing left over.
  expect(leftovers(map), where).toEqual(CLEAN)

  // 2: after the last request, every level change is on its route.
  const path = (map.story as unknown as { _resolution: { states: { drillPath: string[] }[] } })
    ._resolution.states[target].drillPath
  let common = 0
  while (common < trailAtRequest.length && trailAtRequest[common] === path[common]) common++
  for (const event of levelEvents.slice(eventsBefore)) {
    if (event.kind === 'down') expect(isPrefix(event.trail, path), where).toBe(true)
    else {
      expect(isPrefix(event.trail, trailAtRequest), where).toBe(true)
      expect(event.trail.length, where).toBeGreaterThanOrEqual(common)
    }
  }

  // 8: every change is closed by one end for it, or by another change.
  const scene = log.filter((entry) => !entry.startsWith('settled'))
  expect(scene[0], where).toBe('change:0')
  for (let i = 0; i < scene.length; i++) {
    if (!scene[i].startsWith('change')) continue
    const next = scene[i + 1]
    expect(next, where).toBeDefined()
    if (next.startsWith('end')) expect(next.slice(4), where).toBe(scene[i].slice(7))
    else expect(next.startsWith('change'), where).toBe(true)
  }
  expect(scene.filter((e) => e.startsWith('end')).length, where).toBe(
    scene.filter((e, i) => e.startsWith('change') && scene[i + 1]?.startsWith('end')).length,
  )
  expect(scene[scene.length - 1], where).toBe(`end:${target}`)

  // 5: a request that landed resolved true, and one replaced first resolved false.
  for (const r of requests) {
    expect(r.result, where).toBeTypeOf('boolean')
    const after = log.slice(r.at)
    const nextScene = after.find((e) => e.startsWith('change') || e.startsWith('end'))
    if (r.silent) {
      // A re-apply announces nothing; it loses only to a change made before it landed.
      const settledAt = after.findIndex((e) => e.startsWith(`settled:${requests.indexOf(r)}:`))
      const replaced = after.slice(0, settledAt).some((e) => e.startsWith('change'))
      expect(r.result, where).toBe(!replaced)
    } else {
      expect(r.result, where).toBe(nextScene === `end:${r.index}`)
    }
  }

  for (const m of maps) {
    m.destroy()
    m.element.remove()
  }
  maps = []
}

beforeEach(() => installFrames())

afterEach(() => {
  for (const map of maps) {
    map.destroy()
    map.element.remove()
  }
  maps = []
  uninstallFrames()
})

describe('the story scheduler under random sequences', () => {
  it(`lands exactly on the last request, over ${SEEDS} seeds`, async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      try {
        await runSeed(seed)
      } catch (error) {
        // The seed first, so a failure replays with nothing else to go on.
        if (error instanceof Error && !error.message.includes(`seed ${seed}`)) {
          error.message = `seed ${seed}: ${error.message}`
        }
        throw error
      }
    }
  }, 240_000)
})
