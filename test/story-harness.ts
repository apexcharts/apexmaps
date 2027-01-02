/**
 * Shared fixtures for the story suites: a three-level geography, gated map
 * loaders, a manual frame queue and a snapshot of everything a scene decides.
 *
 * The frames run 16 ms apart off a queue the test pumps, because a clock that
 * finishes every move in one frame can never land a request in the middle of
 * one, and landing requests mid-move is the whole point of these suites.
 */
import { vi } from 'vitest'

import ApexMaps from '../src/ApexMaps'
import type { ApexMapsOptions, Series, StoryOptions } from '../src/types'

export function box(properties: Record<string, string>, lon: number, lat: number, size = 6) {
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

export const STATES = {
  type: 'FeatureCollection',
  features: [
    box({ abbr: 'CA', name: 'California' }, -30, 0, 12),
    box({ abbr: 'TX', name: 'Texas' }, 10, 0, 12),
  ],
}

export const COUNTIES = {
  type: 'FeatureCollection',
  features: [
    box({ fips: '06001', name: 'Alameda', state_abbr: 'CA' }, -30, 0, 5),
    box({ fips: '06037', name: 'Los Angeles', state_abbr: 'CA' }, -24, 0, 5),
    box({ fips: '06075', name: 'San Francisco', state_abbr: 'CA' }, -30, 6, 5),
    box({ fips: '48001', name: 'Anderson', state_abbr: 'TX' }, 10, 0, 5),
    box({ fips: '48113', name: 'Dallas', state_abbr: 'TX' }, 16, 0, 5),
  ],
}

export const TRACTS = {
  type: 'FeatureCollection',
  features: [
    box({ code: 'T1', name: 'Tract 1', county: '06037' }, -24, 0, 2),
    box({ code: 'T2', name: 'Tract 2', county: '06037' }, -22, 2, 2),
    box({ code: 'T3', name: 'Tract 3', county: '06075' }, -30, 6, 2),
  ],
}

export const ROWS = [
  { key: 'CA', value: 40 },
  { key: 'TX', value: 30 },
  { key: '06001', value: 1 },
  { key: '06037', value: 10 },
  { key: '06075', value: 8 },
  { key: '48001', value: 2 },
  { key: '48113', value: 26 },
  { key: 'T1', value: 3 },
  { key: 'T2', value: 9 },
]

/** The same keys, valued the other way round, so a scene's series shows in the fills. */
export const ALT_ROWS = ROWS.map((row, i) => ({ key: row.key, value: 100 - i * 7 }))

// --- the frame queue --------------------------------------------------------

let queue = new Map<number, FrameRequestCallback>()
let nextFrame = 0
let clock = 0

/** Install the queue and fake timers. Call from `beforeEach`. */
export function installFrames(): void {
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
}

export function uninstallFrames(): void {
  vi.useRealTimers()
  vi.unstubAllGlobals()
}

/** Let every promise continuation that is ready run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 40; i++) await Promise.resolve()
}

/** Run `count` frames, `ms` apart, with the timers advanced alongside. */
export async function pump(count = 1, ms = 16): Promise<void> {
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
export async function until<T>(promise: Promise<T>, max = 600): Promise<T> {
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
export async function idle(max = 600): Promise<void> {
  await flush()
  for (let i = 0; i < max && (queue.size > 0 || vi.getTimerCount() > 0); i++) await pump()
  await flush()
}

/** Pump until `test` holds. */
export async function when(test: () => boolean, max = 600): Promise<void> {
  await flush()
  for (let i = 0; i < max && !test(); i++) await pump()
  if (!test()) throw new Error('condition never held')
}

// --- maps -------------------------------------------------------------------

export interface Ids {
  states: string
  counties: string
  tracts: string
}

let run = 0

/** Fresh registry ids, so each test loads its packs afresh. */
export function freshIds(prefix: string): Ids {
  run++
  return {
    states: `${prefix}${run}/states`,
    counties: `${prefix}${run}/counties`,
    tracts: `${prefix}${run}/tracts`,
  }
}

/** Register the three levels. A gated level answers only when its release is called. */
export function registerLevels(ids: Ids, gate: { counties?: boolean; tracts?: boolean } = {}) {
  const releases: (() => void)[] = []
  const register = (id: string, data: unknown, keyField: string, gated?: boolean) => {
    if (!gated) {
      ApexMaps.registerMap(id, data as never, { keyField } as never)
      return
    }
    let release: () => void = () => {}
    const pending = new Promise((done) => (release = () => done(data as never)))
    releases.push(() => release())
    ApexMaps.registerMap(id, () => pending as never, { keyField } as never)
  }
  register(ids.states, STATES, 'abbr')
  register(ids.counties, COUNTIES, 'fips', gate.counties)
  register(ids.tracts, TRACTS, 'code', gate.tracts)
  return () => releases.forEach((release) => release())
}

/** A choropleth over every level, drilling states to counties to tracts. */
export function levelSeries(ids: Ids, name = 'Sales', data = ROWS): Series {
  return {
    type: 'choropleth',
    name,
    joinBy: { data: 'key' },
    data,
    drilldown: {
      map: (context: { depth: number }) =>
        context.depth === 1 ? ids.counties : context.depth === 2 ? ids.tracts : null,
    },
  } as unknown as Series
}

export function storyOptions(ids: Ids, story: StoryOptions, extra: ApexMapsOptions = {}) {
  return {
    chart: { width: 400, height: 300 },
    geo: { map: ids.states, projection: 'equirectangular' },
    debug: { enabled: false },
    series: [levelSeries(ids)],
    annotations: {
      features: [{ id: 'ca-note', key: 'CA', label: 'California' }],
      points: [{ id: 'static', at: [0, 5], label: 'Always here' }],
    },
    story,
    ...extra,
  } as ApexMapsOptions
}

// --- snapshots --------------------------------------------------------------

const round = (n: number) => Math.round(n * 1e6) / 1e6

/** Everything a scene decides, as the map on screen shows it. */
export function snapshot(map: ApexMaps) {
  const el = map.element
  const fills: Record<string, string | null> = {}
  for (const path of el.querySelectorAll('path.apexmaps-feature')) {
    fills[path.getAttribute('data-key') ?? ''] = path.getAttribute('fill')
  }
  const annotations = [
    ...el.querySelectorAll(
      '.apexmaps-annotations [data-annotation]:not(.apexmaps-annotation--exiting)',
    ),
  ]
    .map((node) => node.getAttribute('data-annotation'))
    .sort()
  const camera = map.viewport.camera
  return {
    layout: map.config.geo.layout ?? null,
    drill: map.drillPath.map((level) => level.key),
    selection: [...map.selection].sort(),
    annotations,
    fills,
    series: (map.series[0] as unknown as { config?: { name?: string } })?.config?.name,
    camera: { k: round(camera.k), x: round(camera.x), y: round(camera.y) },
    rotation: map.rotation.map(round),
  }
}

/** What must be gone once everything has landed (invariants 3 and 4). */
export function leftovers(map: ApexMaps) {
  const el = map.element
  return {
    ghosts: el.querySelectorAll('.apexmaps-ghost').length,
    seeded: [...el.querySelectorAll('path.apexmaps-feature')].filter(
      (p) => p.getAttribute('stroke-opacity') === '0' || (p as SVGElement).style.transitionDelay,
    ).length,
    morphing: el.classList.contains('apexmaps--morphing'),
    drilling: (map as unknown as { _drilling: boolean })._drilling,
  }
}

export const CLEAN = { ghosts: 0, seeded: 0, morphing: false, drilling: false }
