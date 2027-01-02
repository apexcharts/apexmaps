// @vitest-environment jsdom
/**
 * Who owns the level on screen, and what a newer request does to one in flight.
 *
 * A story scene asks for an absolute level (a drill trail, a layout) and a
 * newer scene can ask for another one at any point of the first one's way
 * there: during the framing flight, while the child pack downloads, or during
 * the settle after the swap. Whatever the timing, the newest request has to
 * win, and nothing the superseded one still has in flight may change the map
 * afterwards. The same goes for the series and layout a scene draws, which
 * must never leak into the page's own options or the spec saved from them.
 *
 * The frames here run off a manual queue, 16 ms apart, because a clock that
 * finishes every move in one frame (the drilldown suite's) can never land a
 * request in the middle of one. Geometry loaders resolve when a test says so.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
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
import type { ApexMapsOptions, GeoInput, Series } from '../src/types'

function box(properties: Record<string, string>, lon: number, lat: number, size = 6) {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon, lat],
          [lon + size, lat],
          [lon + size, lat + size],
          [lon, lat + size],
          [lon, lat],
        ],
      ],
    },
  }
}

const STATES = {
  type: 'FeatureCollection',
  features: [
    box({ abbr: 'CA', name: 'California' }, -30, 0, 12),
    box({ abbr: 'TX', name: 'Texas' }, 10, 0, 12),
  ],
}

const COUNTIES = {
  type: 'FeatureCollection',
  features: [
    box({ fips: '06001', name: 'Alameda', state_abbr: 'CA' }, -30, 0, 5),
    box({ fips: '06037', name: 'Los Angeles', state_abbr: 'CA' }, -24, 0, 5),
    box({ fips: '06075', name: 'San Francisco', state_abbr: 'CA' }, -30, 6, 5),
    box({ fips: '48001', name: 'Anderson', state_abbr: 'TX' }, 10, 0, 5),
    box({ fips: '48113', name: 'Dallas', state_abbr: 'TX' }, 16, 0, 5),
  ],
}

/** A third level, so a trail can differ in its last key only. */
const TRACTS = {
  type: 'FeatureCollection',
  features: [
    box({ code: 'T1', name: 'Tract 1', county: '06037' }, -24, 0, 2),
    box({ code: 'T2', name: 'Tract 2', county: '06037' }, -22, 2, 2),
    box({ code: 'T3', name: 'Tract 3', county: '06075' }, -30, 6, 2),
  ],
}

const ROWS = [
  { key: 'CA', value: 40 },
  { key: 'TX', value: 30 },
  { key: '06001', value: 1 },
  { key: '06037', value: 10 },
  { key: '06075', value: 8 },
  { key: '48001', value: 2 },
  { key: '48113', value: 26 },
]

/** The private surface a story drives. */
interface Internals {
  _drillToPath(
    keys: readonly string[],
    change?: { motion?: 'cut' | 'full'; settle?: boolean; announce?: boolean },
    alive?: () => boolean,
  ): Promise<string[]>
  _abortLevelChange(): void
  _setLayout(layout: string | null, change?: { motion?: 'cut' | 'full' }): Promise<boolean>
  _setSceneSeries(series: readonly Series[] | null, redraw?: boolean): void
  _drilling: boolean
}
const inner = (map: ApexMaps) => map as unknown as Internals

// --- the frame queue --------------------------------------------------------

let queue = new Map<number, FrameRequestCallback>()
let nextFrame = 0
let clock = 0

/** Let every promise continuation that is ready run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

/** Run `count` frames, `ms` apart, with the timers advanced alongside. */
async function pump(count = 1, ms = 16): Promise<void> {
  for (let i = 0; i < count; i++) {
    clock += ms
    const due = [...queue.values()]
    queue = new Map()
    for (const callback of due) callback(clock)
    await vi.advanceTimersByTimeAsync(ms)
    await flush()
  }
}

/** Pump until `promise` settles, and hand back what it settled with. */
async function until<T>(promise: Promise<T>, max = 400): Promise<T> {
  let settled = false
  let value: T | undefined
  let error: unknown
  let failed = false
  promise.then(
    (v) => {
      settled = true
      value = v
    },
    (e) => {
      settled = failed = true
      error = e
    },
  )
  await flush()
  for (let i = 0; i < max && !settled; i++) await pump()
  if (!settled) throw new Error('never settled')
  if (failed) throw error
  return value as T
}

/** Pump until no frame or timer is waiting: everything has landed. */
async function idle(max = 400): Promise<void> {
  await flush()
  for (let i = 0; i < max && (queue.size > 0 || vi.getTimerCount() > 0); i++) await pump()
}

/** Pump until `test` holds. */
async function when(test: () => boolean, max = 400): Promise<void> {
  await flush()
  for (let i = 0; i < max && !test(); i++) await pump()
  if (!test()) throw new Error('condition never held')
}

// --- fixtures ---------------------------------------------------------------

let el: HTMLElement
let map: ApexMaps | null = null
let run = 0
let ids: { states: string; counties: string; tracts: string; other: string; elsewhere: string }

/** Register `id` with a loader that answers only when released. */
function gated(id: string, data: unknown, meta: Record<string, unknown>) {
  let release: () => void = () => {}
  ApexMaps.registerMap(
    id,
    () => new Promise((done) => (release = () => done(data as never))),
    meta as never,
  )
  return () => release()
}

async function build({
  gateCounties = false,
  options = {},
}: { gateCounties?: boolean; options?: ApexMapsOptions } = {}) {
  ApexMaps.registerMap(ids.states, STATES as never, { keyField: 'abbr' } as never)
  ApexMaps.registerMap(ids.tracts, TRACTS as never, { keyField: 'code' } as never)
  const releaseCounties = gateCounties
    ? gated(ids.counties, COUNTIES, { keyField: 'fips' })
    : (ApexMaps.registerMap(ids.counties, COUNTIES as never, { keyField: 'fips' } as never),
      () => {})
  map = new ApexMaps(el, {
    chart: { width: 400, height: 300 },
    geo: { map: ids.states, projection: 'equirectangular' },
    debug: { enabled: false },
    series: [
      {
        name: 'Sales',
        joinBy: { data: 'key' },
        data: ROWS,
        drilldown: {
          map: (context: { depth: number; from?: string }) =>
            context.from === ids.other
              ? ids.elsewhere
              : context.depth === 1
                ? ids.counties
                : ids.tracts,
        },
      },
    ],
    ...options,
  } as ApexMapsOptions)
  await until(map.render())
  return { map, releaseCounties }
}

/** Every drilldown and drillup, in order, as `down:KEY` and `up:DEPTH`. */
function record(instance: ApexMaps): string[] {
  const seen: string[] = []
  instance.on('drilldown', (e) => seen.push(`down:${e.key}`))
  instance.on('drillup', (e) => seen.push(`up:${e.depth}`))
  return seen
}

const keysOnScreen = () =>
  [...el.querySelectorAll('path.apexmaps-feature')].map((p) => p.getAttribute('data-key'))
const ghosts = () => el.querySelectorAll('.apexmaps-ghost').length
const seeded = () =>
  [...el.querySelectorAll('path.apexmaps-feature')].filter(
    (p) => p.getAttribute('stroke-opacity') === '0',
  ).length
/** The name of the series drawn first, as built from the resolved options. */
const drawnName = (instance: ApexMaps) =>
  (instance.series[0] as unknown as { config?: { name?: string } }).config?.name
const fillOf = (key: string) =>
  el.querySelector(`path.apexmaps-feature[data-key="${key}"]`)?.getAttribute('fill')

/** How many fading copies were mounted while `fn` ran and the map settled. */
async function countGhosts(fn: () => Promise<unknown>): Promise<number> {
  let mounted = 0
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node instanceof HTMLElement && node.classList.contains('apexmaps-ghost')) mounted++
      }
    }
  })
  observer.observe(el, { childList: true, subtree: true })
  await fn()
  await idle()
  await flush()
  observer.disconnect()
  return mounted
}

beforeEach(() => {
  run++
  ids = {
    states: `level${run}/states`,
    counties: `level${run}/counties`,
    tracts: `level${run}/tracts`,
    other: `level${run}/other`,
    elsewhere: `level${run}/elsewhere`,
  }
  el = document.createElement('div')
  document.body.appendChild(el)
  queue = new Map()
  nextFrame = 0
  clock = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('requestAnimationFrame', ((callback: FrameRequestCallback) => {
    const id = ++nextFrame
    queue.set(id, callback)
    return id
  }) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) => {
    queue.delete(id)
  }) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy()
  map = null
  el.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// --- tests ------------------------------------------------------------------

describe('aborting a level change', () => {
  it('commits nothing and emits nothing when aborted during the framing flight', async () => {
    const { map } = await build()
    const events = record(map)
    const drilling = map.drillTo('CA')
    await pump(3)
    expect(map.camera!.animating).toBe(true)

    inner(map)._abortLevelChange()

    expect(await until(drilling)).toBe(false)
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(keysOnScreen()).toEqual(['CA', 'TX'])
    expect(events).toEqual([])
    expect(ghosts()).toBe(0)
    expect(inner(map)._drilling).toBe(false)
  })

  it('commits nothing when the child pack arrives after the abort', async () => {
    const { map, releaseCounties } = await build({ gateCounties: true })
    const events = record(map)
    const drilling = map.drillTo('CA')
    // Framed, and now waiting on the pack.
    await when(() => !map.camera!.animating)

    inner(map)._abortLevelChange()
    releaseCounties()

    expect(await until(drilling)).toBe(false)
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(map.mapId).toBe(ids.states)
    expect(keysOnScreen()).toEqual(['CA', 'TX'])
    expect(events).toEqual([])
  })

  it('frees the lock, so the next click drills', async () => {
    const { map, releaseCounties } = await build({ gateCounties: true })
    const events = record(map)
    const first = map.drillTo('CA')
    await when(() => !map.camera!.animating)
    // A level change is running, so a second one is refused, as it always was.
    expect(await map.drillTo('TX')).toBe(false)

    inner(map)._abortLevelChange()
    el.querySelector('path.apexmaps-feature[data-key="TX"]')!.dispatchEvent(
      new window.MouseEvent('click', { bubbles: true }),
    )
    await pump(2)
    // Both drills wait on the one request for the counties, and only the one
    // that is still current may act on it.
    releaseCounties()
    await idle()

    expect(await first).toBe(false)
    expect(map.drillPath.map((l) => l.key)).toEqual(['TX'])
    expect(keysOnScreen()).toEqual(['48001', '48113'])
    expect(events).toEqual(['down:TX'])
  })

  it('leaves the newer change its copy and its lock when the stale one finishes', async () => {
    const { map } = await build()
    const drilling = map.drillTo('CA')
    // Past the swap and into the settle, with the outgoing level fading out.
    await when(() => map.drillDepth === 1)
    await pump(2)
    expect(ghosts()).toBe(1)

    inner(map)._abortLevelChange()
    const climbing = map.drillUp()
    expect(ghosts()).toBe(1)

    // The stopped drill wakes up and runs its `finally` now.
    expect(await drilling).toBe(true)
    await flush()
    expect(ghosts()).toBe(1)
    expect(inner(map)._drilling).toBe(true)
    expect(await map.drillTo('TX')).toBe(false)

    expect(await until(climbing)).toBe(true)
    await idle()
    expect(ghosts()).toBe(0)
    expect(inner(map)._drilling).toBe(false)
  })

  it('emits the drillup a climb owes at once, ahead of what replaces it', async () => {
    const { map } = await build()
    await until(map.drillTo('CA'))
    await idle()
    const events = record(map)

    const climbing = map.drillUp()
    await pump(2)
    // The climb happened at once, but it reports after its settle.
    expect(map.drillDepth).toBe(0)
    expect(events).toEqual([])

    inner(map)._abortLevelChange()
    expect(events).toEqual(['up:0'])

    await until(inner(map)._drillToPath(['TX']))
    expect(await climbing).toBe(true)
    await idle()
    expect(events).toEqual(['up:0', 'down:TX'])
  })

  it('starts no ripple or settle for a change a drilldown handler superseded', async () => {
    const { map } = await build()
    map.on('drilldown', () => inner(map)._abortLevelChange())
    const drilling = map.drillTo('CA')
    await when(() => map.drillDepth === 1)

    expect(seeded()).toBe(0)
    expect(map.camera!.animating).toBe(false)
    expect(await until(drilling)).toBe(true)
  })

  it('frees the lock when a map change abandons a drill waiting on its pack', async () => {
    // The pack never arrives. Before, the drill held the lock until it did, so
    // the map that replaced the level refused every drill from then on.
    const { map } = await build({ gateCounties: true })
    ApexMaps.registerMap(ids.other, STATES as never, { keyField: 'abbr' } as never)
    ApexMaps.registerMap(ids.elsewhere, COUNTIES as never, { keyField: 'fips' } as never)
    const events = record(map)
    const stale = map.drillTo('CA')
    await when(() => !map.camera!.animating)

    await until(map.updateOptions({ geo: { map: ids.other } }))
    expect(map.mapId).toBe(ids.other)

    expect(await until(map.drillTo('TX'))).toBe(true)
    expect(keysOnScreen()).toEqual(['48001', '48113'])
    expect(events).toEqual(['down:TX'])
    void stale
  })
})

describe('drilling to an absolute trail', () => {
  it('goes down a level and back to the top', async () => {
    const { map } = await build()
    const events = record(map)

    expect(await until(inner(map)._drillToPath(['CA']))).toEqual(['CA'])
    expect(keysOnScreen()).toEqual(['06001', '06037', '06075'])

    expect(await until(inner(map)._drillToPath([]))).toEqual([])
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(keysOnScreen()).toEqual(['CA', 'TX'])
    expect(events).toEqual(['down:CA', 'up:0'])
  })

  it('animates only the last level change of a trail', async () => {
    const { map } = await build()
    const framed: string[] = []
    const frameFeature = map.frameFeature.bind(map)
    map.frameFeature = (key, options) => {
      framed.push(key)
      return frameFeature(key, options)
    }
    const events = record(map)

    const copies = await countGhosts(async () => {
      expect(await until(inner(map)._drillToPath(['CA', '06037']))).toEqual(['CA', '06037'])
    })
    expect(framed).toEqual(['06037'])
    expect(copies).toBe(1)
    expect(keysOnScreen()).toEqual(['T1', 'T2'])

    // A sibling at the deepest level: one climb, as a cut, then one drill.
    framed.length = 0
    const next = await countGhosts(async () => {
      expect(await until(inner(map)._drillToPath(['CA', '06075']))).toEqual(['CA', '06075'])
    })
    expect(framed).toEqual(['06075'])
    expect(next).toBe(1)
    expect(keysOnScreen()).toEqual(['T3'])
    expect(events).toEqual(['down:CA', 'down:06037', 'up:1', 'down:06075'])
  })

  it('lands back at the top when reversed while the child pack loads', async () => {
    const { map, releaseCounties } = await build({ gateCounties: true })
    const events = record(map)
    const down = inner(map)._drillToPath(['CA'])
    await pump(4)
    expect(map.camera!.animating).toBe(true)

    expect(await until(inner(map)._drillToPath([]))).toEqual([])
    expect(map.camera!.animating).toBe(false)

    releaseCounties()
    expect(await until(down)).toEqual([])
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(keysOnScreen()).toEqual(['CA', 'TX'])
    expect(events).toEqual([])
    expect(inner(map)._drilling).toBe(false)
  })

  it('lands back at the top when reversed during the settle, with nothing left over', async () => {
    const { map } = await build()
    const events = record(map)
    void inner(map)._drillToPath(['CA'])
    await when(() => map.drillDepth === 1)
    await pump(2)
    expect(seeded()).toBeGreaterThan(0)

    expect(await until(inner(map)._drillToPath([]))).toEqual([])
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(keysOnScreen()).toEqual(['CA', 'TX'])
    expect(events).toEqual(['down:CA', 'up:0'])
    expect(ghosts()).toBe(0)
    expect(seeded()).toBe(0)
    expect(el.querySelector('path.apexmaps-feature[style*="delay"]')).toBe(null)
    expect(inner(map)._drilling).toBe(false)
  })

  it('joins a call heading to the same trail rather than starting over', async () => {
    const { map, releaseCounties } = await build({ gateCounties: true })
    const events = record(map)
    const click = map.drillTo('CA')
    await pump(4)
    const first = inner(map)._drillToPath(['CA'])
    const second = inner(map)._drillToPath(['CA'])
    await pump(2)
    releaseCounties()

    expect(await until(second)).toEqual(['CA'])
    expect(await until(first)).toEqual(['CA'])
    expect(await click).toBe(true)
    await idle()
    expect(events).toEqual(['down:CA'])
  })

  it('joins a trail still between its levels rather than aborting it', async () => {
    // The first level of the trail is still loading, so the level change in
    // flight heads for ['CA'] only; the trail itself is what the second call
    // has to recognise.
    const { map, releaseCounties } = await build({ gateCounties: true })
    const events = record(map)
    const first = inner(map)._drillToPath(['CA', '06037'])
    await pump(2)
    const second = inner(map)._drillToPath(['CA', '06037'])
    await pump(2)
    releaseCounties()

    expect(await until(first)).toEqual(['CA', '06037'])
    expect(await until(second)).toEqual(['CA', '06037'])
    await idle()
    expect(events).toEqual(['down:CA', 'down:06037'])
  })

  it('lets no call that joined an older one override a newer one', async () => {
    const { map, releaseCounties } = await build({ gateCounties: true })
    const events = record(map)
    const first = inner(map)._drillToPath(['CA'])
    await pump(2)
    // Joins the first, then waits on it.
    const joined = inner(map)._drillToPath(['CA'])
    // Newer than both, while they wait.
    const back = inner(map)._drillToPath([])
    releaseCounties()

    expect(await until(back)).toEqual([])
    expect(await until(first)).toEqual([])
    expect(await until(joined)).toEqual([])
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(keysOnScreen()).toEqual(['CA', 'TX'])
    expect(events).toEqual([])
  })

  it('stops at the deepest level it reached when a key declines, and says why', async () => {
    const { map } = await build()
    expect(await until(inner(map)._drillToPath(['CA', 'NOPE']))).toEqual(['CA'])
    expect(map.warnings.join('\n')).toContain(
      'drill path ["CA","NOPE"] stopped at ["CA"]: "NOPE" is not a feature of the level on screen.',
    )
  })

  it('cuts straight to the level when asked to', async () => {
    const { map } = await build()
    const framed: string[] = []
    const frameFeature = map.frameFeature.bind(map)
    map.frameFeature = (key, options) => {
      framed.push(key)
      return frameFeature(key, options)
    }
    const copies = await countGhosts(async () => {
      await until(inner(map)._drillToPath(['CA'], { motion: 'cut' }))
      expect(map.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
      expect(seeded()).toBe(0)
    })
    expect(framed).toEqual([])
    expect(copies).toBe(0)
  })

  it('leaves the camera on the handoff without a settle, and the copy to fade by time', async () => {
    const { map } = await build()
    await until(inner(map)._drillToPath(['CA'], { settle: false }))
    expect(map.drillDepth).toBe(1)
    // The child sits where the parent was, not on its own fit, for the caller's
    // own move to carry on from.
    expect(map.viewport.camera.k).not.toBeCloseTo(1, 3)
    expect(map.camera!.animating).toBe(false)
    expect(inner(map)._drilling).toBe(false)
    expect(ghosts()).toBe(1)

    await pump(20)
    expect(ghosts()).toBe(0)
  })

  it('announces the level only when asked to', async () => {
    const { map } = await build({ options: { a11y: { enabled: true } } })
    const status = () => el.querySelector('[role="status"]')!.textContent ?? ''

    await until(inner(map)._drillToPath(['CA'], { announce: false }))
    expect(status()).not.toContain('California')
    await until(inner(map)._drillToPath([], { announce: false }))

    await until(inner(map)._drillToPath(['CA']))
    expect(status()).toContain('California')
  })

  it('stops where it is once the caller is no longer interested', async () => {
    const { map } = await build()
    let wanted = true
    // Lost interest between two levels of the trail.
    map.on('drilldown', (e) => {
      if (e.key === 'CA') wanted = false
    })
    const walking = inner(map)._drillToPath(['CA', '06037'], {}, () => wanted)
    expect(await until(walking)).toEqual(['CA'])
    await idle()
    expect(map.drillPath.map((l) => l.key)).toEqual(['CA'])
  })
})

describe('drilling on a globe', () => {
  /** The screen box of the level on screen, or null if it projects to nothing. */
  const onScreen = (instance: ApexMaps) => {
    const bounds = instance.viewport.measure(instance.geo!.collection)
    if (!bounds) return null
    const [ax, ay] = instance.viewport.worldToScreen(bounds[0])
    const [bx, by] = instance.viewport.worldToScreen(bounds[1])
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]
  }

  it('frames the child level, turns back out, and reverses mid drill', async () => {
    const { map, releaseCounties } = await build({
      gateCounties: true,
      options: {
        geo: { map: `level${run}/states`, projection: 'orthographic' },
      } as ApexMapsOptions,
    })
    const events = record(map)

    // Reversed while the pack loads: the sphere is left half turned, and the
    // level is still the top one.
    const down = inner(map)._drillToPath(['CA'])
    await pump(4)
    expect(await until(inner(map)._drillToPath([]))).toEqual([])
    releaseCounties()
    expect(await until(down)).toEqual([])
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(events).toEqual([])

    // Then all the way down: the child is on the visible face and framed.
    expect(await until(inner(map)._drillToPath(['CA']))).toEqual(['CA'])
    await idle()
    expect(keysOnScreen()).toEqual(['06001', '06037', '06075'])
    const box = onScreen(map)!
    expect(box).not.toBe(null)
    expect(box[0]).toBeGreaterThanOrEqual(-1)
    expect(box[1]).toBeGreaterThanOrEqual(-1)
    expect(box[2]).toBeLessThanOrEqual(401)
    expect(box[3]).toBeLessThanOrEqual(301)
    expect(Math.max(box[2] - box[0], box[3] - box[1])).toBeGreaterThan(200)

    // And out again, to the top level facing its data.
    expect(await until(inner(map)._drillToPath([]))).toEqual([])
    await idle()
    expect(keysOnScreen()).toEqual(['CA', 'TX'])
    expect(onScreen(map)).not.toBe(null)
    expect(events).toEqual(['down:CA', 'up:0'])
  })
})

describe('the scene overlay', () => {
  const SCENE: Series[] = [
    {
      name: 'Scene',
      joinBy: { data: 'key' },
      data: [
        { key: 'CA', value: 1 },
        { key: 'TX', value: 100 },
      ],
    } as Series,
  ]

  it('draws a scene’s series without writing them into the options or the spec', async () => {
    const { map } = await build()
    const options = JSON.stringify(map.userOptions)
    const spec = map.toSpec()
    const before = fillOf('CA')

    inner(map)._setSceneSeries(SCENE)

    expect(drawnName(map)).toBe('Scene')
    expect(fillOf('CA')).not.toBe(before)
    expect(JSON.stringify(map.userOptions)).toBe(options)
    expect(map.toSpec()).toEqual(spec)
  })

  it('keeps the scene’s series through updateOptions and updateSeries', async () => {
    const { map } = await build()
    inner(map)._setSceneSeries(SCENE)

    await until(map.updateOptions({ chart: { background: '#eeeeee' } }))
    expect(drawnName(map)).toBe('Scene')

    // The page's own series change underneath, for when the scene lets go.
    map.updateSeries([{ name: 'Revised', joinBy: { data: 'key' }, data: ROWS } as Series])
    expect(drawnName(map)).toBe('Scene')
    expect(map.userOptions.series?.[0].name).toBe('Revised')

    inner(map)._setSceneSeries(null)
    expect(drawnName(map)).toBe('Revised')
  })

  it('fills in a scene series’ defaults as it would a configured one', async () => {
    const { map } = await build()
    inner(map)._setSceneSeries(SCENE)
    const configured = (map as unknown as { _baseConfig: { series: object[] } })._baseConfig
      .series[0]
    const scene = map.config.series[0] as Record<string, unknown>
    expect(Object.keys(scene).sort()).toEqual(Object.keys(configured).sort())
  })

  it('draws the level a scene drills into in the scene’s series from the start', async () => {
    const { map } = await build()
    const drilled: string[] = []
    map.on('drilldown', () => drilled.push(drawnName(map) ?? ''))
    inner(map)._setSceneSeries([{ ...SCENE[0], drilldown: { map: ids.counties } } as Series], false)
    // Only recorded: the level on screen is still drawn in the page's series.
    expect(drawnName(map)).toBe('Sales')

    await until(inner(map)._drillToPath(['CA']))
    expect(drilled).toEqual(['Scene'])
  })

  it('saves the map the page named, not the level a scene drilled into', async () => {
    const { map } = await build()
    await until(map.drillTo('CA'))
    // Without a story, a spec taken after a drill names the child, as it did.
    expect(map.toSpec().geo?.map).toBe(ids.counties)
    await until(map.drillUp())

    inner(map)._setSceneSeries(null)
    await until(inner(map)._drillToPath(['CA']))
    expect(map.toSpec().geo?.map).toBe(ids.states)
    expect(map.userOptions.geo?.map).toBe(ids.counties)
  })

  it('reports a layout it cannot draw, and puts the overlay back', async () => {
    const { map } = await build({ options: { debug: { enabled: true } } as ApexMapsOptions })
    const log = vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'groupEnd').mockImplementation(() => {})

    expect(await until(inner(map)._setLayout('hex'))).toBe(false)
    expect(map.config.geo.layout ?? null).toBe(null)
    expect(map.mapId).toBe(ids.states)
    expect(map.warnings.join('\n')).toContain('the scene layout could not be drawn')
    expect(log).toHaveBeenCalled()
  })
})

// --- layouts, on the real packs ------------------------------------------------

const GEO_DIR = resolve(process.cwd(), 'geo')
const hasPacks =
  existsSync(resolve(GEO_DIR, 'us-states-hex.json')) &&
  existsSync(resolve(GEO_DIR, 'us-states-10m.json'))

const readPack = (file: string) =>
  JSON.parse(readFileSync(resolve(GEO_DIR, file), 'utf8')) as GeoInput

describe.skipIf(!hasPacks)('a scene layout', () => {
  let releaseHex: (() => void) | null = null
  let hexRequests = 0
  let gateHex = false

  beforeEach(() => {
    hexRequests = 0
    releaseHex = null
    installCatalogue()
    setGeoSource((file) => {
      if (file !== 'us-states-hex.json' || !gateHex) return Promise.resolve(readPack(file))
      hexRequests++
      return new Promise((done) => (releaseHex = () => done(readPack(file))))
    })
  })

  afterEach(() => {
    gateHex = false
    setGeoSource(DEFAULT_GEO_SOURCE)
    _resetGeoLoads()
    _resetRegistry()
    installCatalogue()
  })

  async function buildUs(geo: ApexMapsOptions['geo'] = {}) {
    ApexMaps.registerMap(ids.counties, COUNTIES as never, { keyField: 'fips' } as never)
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: 'us', ...geo },
      debug: { enabled: false },
      series: [
        {
          name: 'Sales',
          joinBy: { data: 'key' },
          data: ROWS,
          drilldown: { map: ids.counties },
        },
      ],
    } as ApexMapsOptions)
    await until(map.render())
    return map
  }

  it('draws through the overlay, leaving the options and the spec alone', async () => {
    const map = await buildUs()
    const options = JSON.stringify(map.userOptions)
    const spec = map.toSpec()

    expect(await until(inner(map)._setLayout('hex'))).toBe(true)
    expect(map.mapId).toBe('us/states@hex')
    expect(map.config.geo.layout).toBe('hex')
    expect(JSON.stringify(map.userOptions)).toBe(options)
    expect(map.toSpec()).toEqual(spec)

    expect(await until(inner(map)._setLayout(null))).toBe(true)
    expect(map.mapMeta?.layout).toBeUndefined()
  })

  it("draws real boundaries for 'none' over a configured layout", async () => {
    const map = await buildUs({ layout: 'hex' })
    expect(map.mapId).toBe('us/states@hex')

    expect(await until(inner(map)._setLayout('none'))).toBe(true)
    expect(map.mapMeta?.layout).toBeUndefined()
    expect(map.toSpec().geo?.layout).toBe('hex')
  })

  it('climbs to the top level first, as a cut, when drilled', async () => {
    const map = await buildUs()
    await until(inner(map)._drillToPath(['CA']))
    expect(map.drillDepth).toBe(1)
    const events = record(map)

    const copies = await countGhosts(async () => {
      expect(await until(inner(map)._setLayout('hex', { motion: 'cut' }))).toBe(true)
    })
    expect(map.drillDepth).toBe(0)
    expect(map.mapId).toBe('us/states@hex')
    expect(events).toEqual(['up:0'])
    expect(copies).toBe(0)
    expect(el.classList.contains('apexmaps--morphing')).toBe(false)
  })

  it('lets a newer layout win while the older one climbs to the top', async () => {
    const map = await buildUs()
    await until(inner(map)._drillToPath(['CA']))
    const events = record(map)

    // The first call climbs, which yields; the second arrives in that gap.
    const first = inner(map)._setLayout('hex', { motion: 'cut' })
    const second = inner(map)._setLayout('none', { motion: 'cut' })

    expect(await until(second)).toBe(true)
    expect(await until(first)).toBe(false)
    await idle()
    expect(map.drillDepth).toBe(0)
    expect(map.mapMeta?.layout).toBeUndefined()
    expect(map.mapId).not.toBe('us/states@hex')
    expect(events).toEqual(['up:0'])
  })

  it('joins a layout still climbing to the top', async () => {
    const map = await buildUs()
    await until(inner(map)._drillToPath(['CA']))
    let updates = 0
    map.on('updated', () => updates++)

    const first = inner(map)._setLayout('hex', { motion: 'cut' })
    const second = inner(map)._setLayout('hex', { motion: 'cut' })

    expect(await until(first)).toBe(true)
    expect(await until(second)).toBe(true)
    expect(map.mapId).toBe('us/states@hex')
    expect(updates).toBe(1)
  })

  it('never moves the camera once superseded', async () => {
    const map = await buildUs()
    gateHex = true
    const hex = inner(map)._setLayout('hex')
    await flush()
    expect(await until(inner(map)._setLayout(null))).toBe(true)
    expect(map.mapMeta?.layout).toBeUndefined()
    map.camera!.jumpTo({ zoom: 2 })
    const camera = { ...map.viewport.camera }

    releaseHex!()
    expect(await until(hex)).toBe(false)
    await idle()
    expect(map.mapMeta?.layout).toBeUndefined()
    expect(map.viewport.camera).toEqual(camera)
  })

  it('joins a call for the layout already on its way', async () => {
    const map = await buildUs()
    gateHex = true
    let updates = 0
    map.on('updated', () => updates++)
    const first = inner(map)._setLayout('hex')
    const second = inner(map)._setLayout('hex')
    await flush()
    releaseHex!()

    expect(await until(first)).toBe(true)
    expect(await until(second)).toBe(true)
    expect(hexRequests).toBe(1)
    expect(updates).toBe(1)
  })
})
