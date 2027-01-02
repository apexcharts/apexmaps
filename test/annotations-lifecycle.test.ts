// @vitest-environment jsdom
/**
 * Annotation lifecycle: keyed nodes, the scene filter, and the fades between.
 *
 * A story scene shows some annotations and hides others. For that to fade
 * rather than pop, an annotation has to keep its nodes while the camera moves
 * under it, since a CSS transition never runs on a node rebuilt every frame.
 * So the contracts here are about identity (a camera frame moves what is
 * there), about what a hidden annotation may and may not do (draw, reserve
 * label space, report that it matches nothing), and about the fades themselves
 * under the timings that break them: a scene that changes its mind mid-fade,
 * reduced motion, a camera move, an export or a level change during one.
 *
 * Frames run off a manual queue and timers are faked, so a test can stop
 * between the frame an annotation first paints in and the one after it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ApexMaps from '../src/ApexMaps'
import { LevelGhost } from '../src/renderers/LevelGhost'
import type { AnnotationFilter } from '../src/components/Annotations'

const WORLD = JSON.parse(
  readFileSync(resolve(process.cwd(), 'node_modules/world-atlas/countries-110m.json'), 'utf8'),
)

const TOKYO: [number, number] = [139.7, 35.7]
const LONDON: [number, number] = [-0.13, 51.5]
const LIMA: [number, number] = [-77, -12]
const ENTERING = 'apexmaps-annotation--entering'
const EXITING = 'apexmaps-annotation--exiting'
/** `chart.animations.speed` left at its default, which is what the fades run for. */
const FADE_MS = 350

// --- the frame queue --------------------------------------------------------

let queue = new Map<number, FrameRequestCallback>()
let nextFrame = 0
/** The frame timestamp, which the camera reads to pace a move. */
let clock = 0

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

/** Run `count` frames, 16 ms apart, with the timers advanced alongside. */
async function pump(count = 1): Promise<void> {
  for (let i = 0; i < count; i++) {
    clock += 16
    const due = [...queue.values()]
    queue = new Map()
    for (const callback of due) callback(clock)
    await vi.advanceTimersByTimeAsync(16)
    await flush()
  }
}

/** Pump until `promise` settles. */
async function until<T>(promise: Promise<T>, max = 400): Promise<T> {
  let settled = false
  let value: T | undefined
  promise.then((v) => {
    settled = true
    value = v
  })
  await flush()
  for (let i = 0; i < max && !settled; i++) await pump()
  if (!settled) throw new Error('never settled')
  return value as T
}

/** Pump until no frame or timer is waiting. */
async function idle(max = 400): Promise<void> {
  await flush()
  for (let i = 0; i < max && (queue.size > 0 || vi.getTimerCount() > 0); i++) await pump()
}

// --- fixtures ---------------------------------------------------------------

let el: HTMLElement
let map: any = null
let run = 0

beforeEach(() => {
  run++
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
  map?.destroy?.()
  map = null
  el.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function render(options: Record<string, unknown>) {
  map = new ApexMaps(el, {
    chart: { width: 960, height: 500 },
    geo: { map: WORLD, projection: 'equalEarth' },
    debug: { enabled: false },
    ...options,
  } as any)
  await until(map.render())
  await idle()
  return map
}

function stubReducedMotion() {
  vi.stubGlobal('matchMedia', ((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia)
}

const filter = (owned: string[], visible: string[]): AnnotationFilter => ({
  owned: new Set(owned),
  visible: new Set(visible),
})
const setFilter = (f: AnnotationFilter | null) => map._setAnnotationFilter(f)

const groupFor = (id: string) =>
  el.querySelector<SVGGElement>(`g.apexmaps-annotation[data-annotation="${id}"]`)
const areaFor = (id: string) =>
  el.querySelector<SVGPathElement>(`path.apexmaps-annotation-area[data-annotation="${id}"]`)
const drawn = () =>
  [...el.querySelectorAll('g.apexmaps-annotation')].map((g) => g.getAttribute('data-annotation'))
const chipX = (id: string) =>
  Number(groupFor(id)!.querySelector('rect.apexmaps-annotation-chip')!.getAttribute('x'))

/** Three owned points and one nobody owns. */
const OWNED = {
  points: [
    { id: 'tokyo', at: TOKYO, label: 'Tokyo' },
    { id: 'london', at: LONDON, label: 'London' },
    { id: 'lima', at: LIMA, label: 'Lima' },
    { at: [18.4, -33.9], label: 'Static note' },
  ],
}

// --- keyed nodes ------------------------------------------------------------

describe('keyed annotation nodes', () => {
  it('keeps each group and area path across camera frames', async () => {
    await render({
      annotations: {
        points: [{ id: 'tokyo', at: TOKYO, label: 'Tokyo', marker: {}, connector: true }],
        areas: [{ id: 'box', bounds: [100, -10, 150, 20], label: 'Region' }],
      },
    })
    const group = groupFor('tokyo')!
    const area = areaFor('box')!
    const before = chipX('tokyo')

    map.camera.jumpTo({ k: 1.2, x: -150, y: -40 })
    await pump()

    expect(groupFor('tokyo')).toBe(group)
    expect(areaFor('box')).toBe(area)
    // Moved, not merely left where it was.
    expect(chipX('tokyo')).not.toBeCloseTo(before, 0)
    const expected = map.viewport.lonLatToScreen(TOKYO)
    const marker = group.querySelector('path.apexmaps-annotation-marker')!
    expect(marker.getAttribute('transform')).toBe(`translate(${expected[0]},${expected[1]})`)
  })

  it('brings a culled annotation back as the same node, in declaration order', async () => {
    await render({ annotations: OWNED })
    const london = groupFor('london')!
    expect(drawn()).toEqual(['tokyo', 'london', 'lima', 'point-3'])

    // London alone off the plot: a wide pan east puts it far left.
    map.camera.jumpTo({ k: 4, x: -2600, y: -400 })
    await pump()
    expect(groupFor('london')).toBeNull()

    map.camera.jumpTo({ k: 1, x: 0, y: 0 })
    await pump()
    expect(groupFor('london')).toBe(london)
    // Paint order is declaration order, so the later of two overlapping chips
    // still wins after one of them has been away.
    expect(drawn()).toEqual(['tokyo', 'london', 'lima', 'point-3'])
  })

  it('rebuilds what a group draws when its options change, keeping the node', async () => {
    await render({ annotations: { points: [{ id: 'note', at: TOKYO, label: 'First' }] } })
    const group = groupFor('note')!

    await map.updateOptions({
      annotations: { points: [{ id: 'note', at: TOKYO, label: 'Second', className: 'lead' }] },
    })
    expect(groupFor('note')).toBe(group)
    expect(group.querySelectorAll('text')).toHaveLength(1)
    expect(group.textContent).toBe('Second')
    expect(group.getAttribute('class')).toBe('apexmaps-annotation apexmaps-annotation--point lead')
  })

  it('draws two annotations that share an id, one each', async () => {
    await render({
      annotations: {
        points: [
          { id: 'twin', at: TOKYO, label: 'One' },
          { id: 'twin', at: LONDON, label: 'Two' },
        ],
      },
    })
    const twins = [...el.querySelectorAll('g.apexmaps-annotation[data-annotation="twin"]')]
    expect(twins.map((g) => g.textContent)).toEqual(['One', 'Two'])

    map.camera.jumpTo({ k: 1, x: -40, y: 0 })
    await pump()
    const after = [...el.querySelectorAll('g.apexmaps-annotation[data-annotation="twin"]')]
    expect(after).toEqual(twins)
  })
})

// --- the filter -------------------------------------------------------------

describe('the scene filter', () => {
  it('draws an owned annotation only while the filter shows it, and every other one always', async () => {
    await render({ annotations: OWNED, chart: { animations: { enabled: false } } })
    setFilter(filter(['tokyo', 'london'], ['tokyo']))
    // Lima is not owned by any scene, so like the static note it stays.
    expect(drawn()).toEqual(['tokyo', 'lima', 'point-3'])

    setFilter(filter(['tokyo', 'london'], ['london']))
    expect(drawn()).toEqual(['london', 'lima', 'point-3'])

    setFilter(filter(['tokyo', 'london'], []))
    expect(drawn()).toEqual(['lima', 'point-3'])
  })

  it('never matches a generated id, so an annotation without an id cannot be hidden', async () => {
    await render({ annotations: OWNED, chart: { animations: { enabled: false } } })
    setFilter(filter(['point-3'], []))
    expect(drawn()).toContain('point-3')
  })

  it('says nothing about a hidden annotation keyed to a feature this level lacks', async () => {
    const features = [{ id: 'county-note', key: '06037', label: 'Los Angeles' }]
    const map0 = await render({
      annotations: { features },
      chart: { animations: { enabled: false } },
    })
    const unmatched = () =>
      map0.warnings.filter((w: string) => w.includes('"06037" matches no feature'))
    expect(unmatched()).toHaveLength(1)

    setFilter(filter(['county-note'], []))
    expect(unmatched()).toHaveLength(0)

    setFilter(filter(['county-note'], ['county-note']))
    expect(unmatched()).toHaveLength(1)

    // A redraw builds its notes from scratch, and a hidden annotation still
    // contributes none.
    setFilter(filter(['county-note'], []))
    await map0.updateSeries([])
    expect(unmatched()).toHaveLength(0)
  })

  it('lists an annotation note once on a turning globe, so hiding it clears it', async () => {
    const map0 = await render({
      geo: { map: WORLD, projection: 'orthographic' },
      annotations: { features: [{ id: 'bad', key: 'NOPE', label: 'Nowhere' }] },
      chart: { animations: { enabled: false } },
    })
    const unmatched = () => map0.warnings.filter((w: string) => w.includes('"NOPE"'))
    expect(unmatched()).toHaveLength(1)
    // Every turning frame redraws the overlay.
    map0.rotateTo([-20, -10, 0])
    await pump(3)
    map0.rotateTo([-40, -10, 0])
    await pump(3)
    expect(unmatched()).toHaveLength(1)

    setFilter(filter(['bad'], []))
    expect(unmatched()).toHaveLength(0)
  })

  it('says nothing about a leaving annotation whose options change mid-fade', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo'], []))
    await map.updateOptions({
      annotations: { points: [{ id: 'tokyo', at: 'nowhere' as never, label: 'Tokyo' }] },
    })
    expect(map.warnings.join('\n')).not.toContain('has no usable "at"')
  })

  it('keeps the filter when the viewport, and with it the component, is rebuilt', async () => {
    await render({ annotations: OWNED, chart: { animations: { enabled: false } } })
    setFilter(filter(['tokyo', 'london'], ['london']))
    const component = map.annotations

    await map.updateOptions({ geo: { projection: 'mercator' } })
    expect(map.annotations).not.toBe(component)
    expect(drawn()).toEqual(['london', 'lima', 'point-3'])
  })
})

// --- fades ------------------------------------------------------------------

describe('fading in and out', () => {
  it('fades a shown annotation in: on at 0 for its first painted frame, then off', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo', 'london'], ['tokyo']))
    await vi.advanceTimersByTimeAsync(FADE_MS)
    expect(groupFor('london')).toBeNull()

    setFilter(filter(['tokyo', 'london'], ['tokyo', 'london']))
    const london = groupFor('london')!
    expect(london.classList.contains(ENTERING)).toBe(true)
    // Nothing else enters: Tokyo was already showing.
    expect(groupFor('tokyo')!.classList.contains(ENTERING)).toBe(false)

    // The first frame paints it at 0; the class comes off in the one after,
    // which is what gives the transition a value to start from.
    await pump()
    expect(london.classList.contains(ENTERING)).toBe(true)
    await pump()
    expect(london.classList.contains(ENTERING)).toBe(false)
    expect(groupFor('london')).toBe(london)
  })

  it('keeps the enter class through camera frames until it comes off', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['london'], []))
    await vi.advanceTimersByTimeAsync(FADE_MS)
    setFilter(filter(['london'], ['london']))
    const london = groupFor('london')!
    const before = chipX('london')

    map.camera.jumpTo({ k: 1, x: -20, y: 0 })
    // The per-frame relayout moves the node and keeps its class.
    await pump()
    expect(groupFor('london')).toBe(london)
    expect(chipX('london')).toBeCloseTo(before - 20, 6)
    expect(london.classList.contains(ENTERING)).toBe(true)
    await pump()
    expect(london.classList.contains(ENTERING)).toBe(false)
  })

  it('fades a hidden annotation out, and removes it by timer once the fade has run', async () => {
    await render({ annotations: OWNED })
    const tokyo = groupFor('tokyo')!

    setFilter(filter(['tokyo'], []))
    expect(groupFor('tokyo')).toBe(tokyo)
    expect(tokyo.classList.contains(EXITING)).toBe(true)
    expect(map.annotations.count).toBe(3)

    await vi.advanceTimersByTimeAsync(FADE_MS - 1)
    expect(tokyo.isConnected).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(tokyo.isConnected).toBe(false)
    expect(drawn()).toEqual(['london', 'lima', 'point-3'])

    // Gone for good: a later frame does not bring it back.
    map.camera.jumpTo({ k: 1, x: -10, y: 0 })
    await pump(2)
    expect(groupFor('tokyo')).toBeNull()
  })

  it('fades an area with its chip', async () => {
    await render({
      annotations: { areas: [{ id: 'box', bounds: [100, -10, 150, 20], label: 'Region' }] },
    })
    const area = areaFor('box')!
    setFilter(filter(['box'], []))
    expect(area.classList.contains(EXITING)).toBe(true)
    expect(groupFor('box')!.classList.contains(EXITING)).toBe(true)
    await vi.advanceTimersByTimeAsync(FADE_MS)
    expect(areaFor('box')).toBeNull()

    setFilter(filter(['box'], ['box']))
    expect(areaFor('box')!.classList.contains(ENTERING)).toBe(true)
    await pump(2)
    expect(areaFor('box')!.classList.contains(ENTERING)).toBe(false)
  })

  it("gives up a leaving chip's label space at once", async () => {
    const options = {
      dataLabels: { enabled: true, minFeatureArea: 0 },
      annotations: {
        points: [
          { id: 'wide', at: [10, 50], label: 'A deliberately wide editorial note about Europe' },
        ],
      },
    }
    await render({ ...options, annotations: { points: [] } })
    const placedWithout = map.labels.placedCount
    map.destroy()
    el.remove()
    el = document.createElement('div')
    document.body.appendChild(el)

    await render(options)
    expect(map.labels.placedCount).toBeLessThan(placedWithout)
    expect(map.annotations.reserved).toHaveLength(1)

    setFilter(filter(['wide'], []))
    // Still on screen, fading, but the labels under it are back already.
    expect(groupFor('wide')!.classList.contains(EXITING)).toBe(true)
    expect(map.annotations.reserved).toHaveLength(0)
    expect(map.labels.placedCount).toBe(placedWithout)

    // And it keeps claiming nothing on the camera frames during its fade.
    map.camera.jumpTo({ k: 1, x: -1, y: 0 })
    await pump()
    expect(map.annotations.reserved).toHaveLength(0)
  })

  it('revives an annotation shown again mid-exit in place, keeping its node', async () => {
    await render({ annotations: OWNED })
    const tokyo = groupFor('tokyo')!

    setFilter(filter(['tokyo'], []))
    await vi.advanceTimersByTimeAsync(FADE_MS / 2)
    setFilter(filter(['tokyo'], ['tokyo']))

    expect(groupFor('tokyo')).toBe(tokyo)
    expect(tokyo.classList.contains(EXITING)).toBe(false)
    // Fading back up from where it was, not re-entering from 0.
    expect(tokyo.classList.contains(ENTERING)).toBe(false)
    expect(map.annotations.reserved).toHaveLength(4)

    await vi.advanceTimersByTimeAsync(FADE_MS)
    expect(tokyo.isConnected).toBe(true)
  })

  it('turns an enter into an exit from where it got to', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo'], []))
    await vi.advanceTimersByTimeAsync(FADE_MS)

    setFilter(filter(['tokyo'], ['tokyo']))
    const tokyo = groupFor('tokyo')!
    expect(tokyo.classList.contains(ENTERING)).toBe(true)

    setFilter(filter(['tokyo'], []))
    expect(tokyo.classList.contains(ENTERING)).toBe(false)
    expect(tokyo.classList.contains(EXITING)).toBe(true)
    // The enter that was due does not put it back.
    await pump(2)
    expect(tokyo.classList.contains(EXITING)).toBe(true)
    await vi.advanceTimersByTimeAsync(FADE_MS)
    expect(tokyo.isConnected).toBe(false)
  })

  it('swaps the classes itself, before the caller has resolved again', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo'], []))
    await vi.advanceTimersByTimeAsync(FADE_MS)
    setFilter(filter(['tokyo'], ['tokyo']))
    const tokyo = groupFor('tokyo')!

    // The component alone, with no resolve after it.
    map.annotations.setFilter(filter(['tokyo'], []))
    expect(tokyo.getAttribute('class')).toBe(
      `apexmaps-annotation apexmaps-annotation--point ${EXITING}`,
    )
  })

  it('keeps a leaving annotation on the camera while it fades', async () => {
    await render({ annotations: OWNED })
    const before = chipX('tokyo')
    setFilter(filter(['tokyo'], []))

    map.camera.jumpTo({ k: 1, x: -60, y: 0 })
    await pump()
    expect(chipX('tokyo')).toBeCloseTo(before - 60, 6)
  })

  it('keeps a leaving annotation on the geography while a globe turns', async () => {
    await render({ annotations: OWNED, geo: { map: WORLD, projection: 'orthographic' } })
    map.rotateTo([-139.7, -35.7, 0])
    await pump()
    setFilter(filter(['tokyo'], []))
    const tokyo = groupFor('tokyo')!

    map.rotateTo([-120, -30, 0])
    await pump()
    expect(groupFor('tokyo')).toBe(tokyo)
    expect(tokyo.classList.contains(EXITING)).toBe(true)
    const expected = map.viewport.lonLatToScreen(TOKYO)
    const marker = groupFor('tokyo')!.querySelector('rect.apexmaps-annotation-chip')!
    const cx = Number(marker.getAttribute('x')) + Number(marker.getAttribute('width')) / 2
    expect(cx).toBeCloseTo(expected[0], 6)
  })

  it('shows every owned annotation again when the filter goes', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo', 'london'], []))
    await vi.advanceTimersByTimeAsync(FADE_MS)
    expect(drawn()).toEqual(['lima', 'point-3'])

    setFilter(null)
    expect(drawn()).toEqual(['tokyo', 'london', 'lima', 'point-3'])
    expect(groupFor('tokyo')!.classList.contains(ENTERING)).toBe(true)
    expect(groupFor('lima')!.classList.contains(ENTERING)).toBe(false)
  })

  it('leaves nothing pending when the map is destroyed mid-fade', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo', 'london'], ['tokyo']))
    await vi.advanceTimersByTimeAsync(FADE_MS)
    await idle()
    // London entering (a frame queued) and Tokyo leaving (a timer set).
    setFilter(filter(['tokyo', 'london'], ['london']))
    expect(queue.size).toBeGreaterThan(0)
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    map.destroy()
    map = null
    expect(vi.getTimerCount()).toBe(0)
    expect(queue.size).toBe(0)
    expect(el.querySelectorAll('.apexmaps-annotation')).toHaveLength(0)
  })
})

// --- reduced motion ---------------------------------------------------------

describe('with no time to fade', () => {
  it('removes a hidden annotation at once and shows one with no enter class, under reduced motion', async () => {
    stubReducedMotion()
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo'], []))
    expect(groupFor('tokyo')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    setFilter(filter(['tokyo'], ['tokyo']))
    expect(groupFor('tokyo')!.classList.contains(ENTERING)).toBe(false)
    expect(queue.size).toBe(0)
  })

  it('does the same with animations off', async () => {
    await render({ annotations: OWNED, chart: { animations: { enabled: false } } })
    setFilter(filter(['tokyo'], []))
    expect(groupFor('tokyo')).toBeNull()
    setFilter(filter(['tokyo'], ['tokyo']))
    expect(groupFor('tokyo')!.classList.contains(ENTERING)).toBe(false)
  })

  it('cuts when asked to, landing any fade still running', async () => {
    await render({ annotations: OWNED })
    const cut = (f: AnnotationFilter) => map._setAnnotationFilter(f, { animate: false })
    setFilter(filter(['tokyo', 'london'], ['london']))
    await vi.advanceTimersByTimeAsync(FADE_MS)
    // Tokyo entering, London leaving.
    setFilter(filter(['tokyo', 'london'], ['tokyo']))
    const tokyo = groupFor('tokyo')!
    expect(tokyo.classList.contains(ENTERING)).toBe(true)
    expect(groupFor('london')!.classList.contains(EXITING)).toBe(true)

    // The same scene again, as a cut: the enter lands at full strength and the
    // exit is over.
    cut(filter(['tokyo', 'london'], ['tokyo']))
    expect(tokyo.classList.contains(ENTERING)).toBe(false)
    expect(groupFor('london')).toBeNull()

    // A cut back: London shows with no enter, Tokyo goes with no exit.
    cut(filter(['tokyo', 'london'], ['london']))
    expect(groupFor('tokyo')).toBeNull()
    expect(groupFor('london')!.getAttribute('class')).toBe(
      'apexmaps-annotation apexmaps-annotation--point',
    )
    expect(vi.getTimerCount()).toBe(0)
  })

  it('revives in a cut as well, with nothing left to remove it later', async () => {
    await render({ annotations: OWNED })
    const tokyo = groupFor('tokyo')!
    setFilter(filter(['tokyo'], []))
    map._setAnnotationFilter(filter(['tokyo'], ['tokyo']), { animate: false })
    expect(groupFor('tokyo')).toBe(tokyo)
    expect(tokyo.classList.contains(EXITING)).toBe(false)
    await vi.advanceTimersByTimeAsync(FADE_MS)
    expect(tokyo.isConnected).toBe(true)
  })

  it('turns the transition off in the stylesheet as well', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ApexMaps.css'), 'utf8')
    const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)]
      .map((m) => m[1])
      .join('\n')
    expect(reduced).toMatch(
      /\.apexmaps-annotation,\s*\.apexmaps-annotation-area\s*\{\s*transition: none;/,
    )
  })
})

// --- export and the level copy ----------------------------------------------

describe('export and the level copy', () => {
  it('leaves a fading-out annotation out of the export, and writes a fading-in one at full strength', async () => {
    await render({ annotations: OWNED })
    setFilter(filter(['tokyo', 'london'], ['tokyo']))
    await vi.advanceTimersByTimeAsync(FADE_MS)
    setFilter(filter(['tokyo', 'london'], ['london']))
    expect(groupFor('tokyo')!.classList.contains(EXITING)).toBe(true)
    expect(groupFor('london')!.classList.contains(ENTERING)).toBe(true)

    // The stylesheet is what holds an entering annotation at 0, and the export
    // copies computed styles; jsdom computes them from a style element in the
    // document, so the rule the library ships is put there.
    const style = document.createElement('style')
    style.textContent = '.apexmaps-annotation--entering { opacity: 0 }'
    document.head.appendChild(style)
    const holder = document.createElement('div')
    try {
      holder.innerHTML = map.getSvgString().replace(/^<\?xml[^>]*>/, '')
    } finally {
      style.remove()
    }
    const exported = [...holder.querySelectorAll('g.apexmaps-annotation')]
    expect(exported.map((g) => g.getAttribute('data-annotation'))).toEqual([
      'london',
      'lima',
      'point-3',
    ])
    for (const g of exported) expect((g as SVGElement).style.opacity).toBe('')
  })

  it('keeps a fading-out annotation out of the copy a level change fades', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.innerHTML =
      '<g class="apexmaps-annotations">' +
      '<g class="apexmaps-annotation apexmaps-annotation--exiting"><text>Going</text></g>' +
      '<g class="apexmaps-annotation"><text>Staying</text></g>' +
      '</g>'
    const plot = document.createElement('div')
    el.appendChild(plot)
    const ghost = LevelGhost.capture({ plot, svg })!
    const copy = plot.querySelector('.apexmaps-ghost')!
    expect(copy.textContent).toBe('Staying')
    ghost.destroy()
  })
})

// --- across a level change --------------------------------------------------

function box(properties: Record<string, string>, lon: number, lat: number, size: number) {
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

describe('across a level change', () => {
  it('keeps a hidden annotation keyed to the other level quiet on both', async () => {
    const states = `lifecycle${run}/states`
    const counties = `lifecycle${run}/counties`
    ApexMaps.registerMap(
      states,
      {
        type: 'FeatureCollection',
        features: [
          box({ abbr: 'CA', name: 'California' }, -30, 0, 12),
          box({ abbr: 'TX', name: 'Texas' }, 10, 0, 12),
        ],
      } as never,
      { keyField: 'abbr' } as never,
    )
    ApexMaps.registerMap(
      counties,
      {
        type: 'FeatureCollection',
        features: [
          box({ fips: '06001', name: 'Alameda', state_abbr: 'CA' }, -30, 0, 5),
          box({ fips: '06037', name: 'Los Angeles', state_abbr: 'CA' }, -24, 0, 5),
        ],
      } as never,
      { keyField: 'fips' } as never,
    )
    await render({
      chart: { width: 400, height: 300 },
      geo: { map: states, projection: 'equirectangular' },
      series: [
        {
          name: 'Sales',
          joinBy: { data: 'key' },
          data: [
            { key: 'CA', value: 1 },
            { key: 'TX', value: 2 },
          ],
          drilldown: { map: counties },
        },
      ],
      annotations: {
        features: [
          { id: 'state-note', key: 'CA', label: 'California' },
          { id: 'county-note', key: '06037', label: 'Los Angeles' },
        ],
      },
    })
    const unmatched = () =>
      map.warnings.filter((w: string) => w.includes('matches no feature')) as string[]
    setFilter(filter(['state-note', 'county-note'], ['state-note']))
    expect(unmatched()).toEqual([])
    expect(drawn()).toEqual(['state-note'])

    // The story shows the county note as it drills; the level change rebuilds
    // the component, and the rebuilt one starts from the map's filter.
    setFilter(filter(['state-note', 'county-note'], ['county-note']))
    expect(await until(map.drillTo('CA'))).toBe(true)
    await idle()
    expect(unmatched()).toEqual([])
    expect(drawn()).toEqual(['county-note'])
  })
})
