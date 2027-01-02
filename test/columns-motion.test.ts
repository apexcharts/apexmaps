// @vitest-environment jsdom
/**
 * Height as an encoding, stage two: motion, state and point data.
 *
 * The driver first, on its own clock: it paints its first frame before
 * returning, moves each run after its delay, and however it ends paints the
 * final heights exactly once. Then the map: the grow on entrance, the tween on
 * an update, reduced motion and the budget, the export that settles it, the
 * lift on hover and focus, muting that lays a class flat, selection, the
 * height key, and heights binned from points.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ApexMaps from '../src/ApexMaps'
import { ColumnMotion } from '../src/elevation/ColumnMotion'
import { resolveEase } from '../src/utils/easing'
import { PixelSeries } from '../src/series/Pixel'
import { PixelColumns } from '../src/elevation/PixelColumns'

const WORLD = JSON.parse(
  readFileSync(resolve(process.cwd(), 'geo/world-countries-110m.json'), 'utf8'),
)
const CSS = readFileSync(resolve(process.cwd(), 'src/elevation/elevation.css'), 'utf8')

// --- the driver -------------------------------------------------------------------

describe('ColumnMotion', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('paints the first frame before returning, from the ground', () => {
    const paint = vi.fn()
    ColumnMotion.run({
      tweens: [{ key: 'a', from: null, to: Float64Array.from([10, 20]), delay: 0 }],
      duration: 100,
      paint,
    })
    expect(paint).toHaveBeenCalledTimes(1)
    const [heights, done] = paint.mock.calls[0]
    expect(done).toBe(false)
    expect([...heights.get('a')]).toEqual([0, 0])
  })

  it('moves each run after its delay, and ends on the final heights once', () => {
    const frames: { a: number; b: number; done: boolean }[] = []
    ColumnMotion.run({
      tweens: [
        { key: 'a', from: null, to: Float64Array.from([10]), delay: 0 },
        { key: 'b', from: Float64Array.from([4]), to: Float64Array.from([20]), delay: 200 },
      ],
      duration: 100,
      ease: resolveEase('linear'),
      paint: (h, done) => frames.push({ a: h.get('a')![0], b: h.get('b')![0], done }),
    })
    vi.advanceTimersByTime(80)
    const early = frames.at(-1)!
    expect(early.a).toBeGreaterThan(0)
    expect(early.a).toBeLessThan(10)
    // Not started yet: still where it was.
    expect(early.b).toBe(4)
    vi.advanceTimersByTime(1000)
    const last = frames.at(-1)!
    expect(last).toEqual({ a: 10, b: 20, done: true })
    expect(frames.filter((f) => f.done)).toHaveLength(1)
  })

  it('settles on demand, and a stop paints nothing more', () => {
    const paint = vi.fn()
    const motion = ColumnMotion.run({
      tweens: [{ key: 'a', from: null, to: Float64Array.from([10]), delay: 0 }],
      duration: 500,
      paint,
    })!
    motion.settle()
    expect(paint).toHaveBeenLastCalledWith(expect.any(Map), true)
    expect([...paint.mock.calls.at(-1)![0].get('a')]).toEqual([10])
    motion.settle()
    vi.advanceTimersByTime(1000)
    expect(paint.mock.calls.filter((c) => c[1])).toHaveLength(1)

    const other = vi.fn()
    const stopped = ColumnMotion.run({
      tweens: [{ key: 'a', from: null, to: Float64Array.from([10]), delay: 0 }],
      duration: 500,
      paint: other,
    })!
    stopped.stop()
    vi.advanceTimersByTime(1000)
    expect(other).toHaveBeenCalledTimes(1)
    expect(stopped.running).toBe(false)
  })

  it('declines when there is nothing to animate', () => {
    const paint = vi.fn()
    expect(ColumnMotion.run({ tweens: [], duration: 100, paint })).toBeNull()
    expect(
      ColumnMotion.run({
        tweens: [{ key: 'a', from: null, to: Float64Array.from([1]), delay: 0 }],
        duration: 0,
        paint,
      }),
    ).toBeNull()
    expect(paint).not.toHaveBeenCalled()
  })
})

// --- on a map ---------------------------------------------------------------------

let el: HTMLElement
let map: ApexMaps | null

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
})

afterEach(() => {
  map?.destroy()
  map = null
  el.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const DATA = [
  { iso_a3: 'USA', value: 10, people: 331 },
  { iso_a3: 'CAN', value: 90, people: 38 },
  { iso_a3: 'BRA', value: 20, people: 213 },
  { iso_a3: 'IND', value: 30, people: 1380 },
  { iso_a3: 'CHN', value: 45, people: 1402 },
  { iso_a3: 'AUS', value: 40, people: 25 },
  { iso_a3: 'RUS', value: 50, people: 144 },
  { iso_a3: 'NGA', value: 60, people: 206 },
]

async function draw(series: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  const { geo, chart, ...rest } = options
  map = new ApexMaps(el, {
    chart: { width: 900, height: 460, ...((chart as object) ?? {}) },
    geo: { map: WORLD, ...((geo as object) ?? {}) },
    series: [{ type: 'pixel', joinBy: 'iso_a3', data: DATA, height: true, ...series }],
    debug: { enabled: false },
    ...rest,
  } as never)
  await map.render()
  return map
}

const faces = () => [...el.querySelectorAll<SVGPathElement>('path.apexmaps-column')]
const facesOf = (key: string) => faces().filter((f) => f.dataset.key === key)
const series = () => map!.series[0] as PixelSeries
const lift = () => el.querySelector<SVGGElement>('g.apexmaps-column-lift')
/** Where a region's back-row top face starts, in world y: smaller is taller. */
const topOf = (key: string) => {
  const top = facesOf(key).find((f) => f.getAttribute('stroke'))
  const m = /^M([-\d.]+),([-\d.]+)/.exec(top?.getAttribute('d') ?? '')
  return m ? Number(m[2]) : Number.NaN
}
const settledD = (key: string) =>
  facesOf(key)
    .map((f) => f.getAttribute('d'))
    .join('|')

function stubReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia)
}

const ENTRANCE = { chart: { animations: { entrance: true } } }

describe('the grow', () => {
  it('grows the columns out of the ground on entrance, and settles on the final outlines', async () => {
    await draw()
    const final = settledD('CAN')
    map!.destroy()
    vi.useFakeTimers()
    await draw({}, ENTRANCE)
    // The first frame is painted before render resolves: the columns are on
    // the ground, so no side has any outline yet.
    const sides = facesOf('CAN').filter((f) => !f.getAttribute('stroke'))
    expect(sides.length).toBeGreaterThan(0)
    expect(sides.every((f) => (f.getAttribute('d') ?? '') === '')).toBe(true)
    vi.advanceTimersByTime(400)
    const mid = settledD('CAN')
    expect(mid).not.toBe(final)
    vi.advanceTimersByTime(3000)
    expect(settledD('CAN')).toBe(final)
  })

  it('grows in place of the fade, which a map without columns still gets', async () => {
    vi.useFakeTimers()
    await draw({}, ENTRANCE)
    expect(el.classList.contains('apexmaps--enter')).toBe(false)
    map!.destroy()
    await draw({ height: undefined }, ENTRANCE)
    expect(el.classList.contains('apexmaps--enter')).toBe(true)
  })

  it('ripples out from the middle of the map', async () => {
    vi.useFakeTimers()
    await draw({}, ENTRANCE)
    vi.advanceTimersByTime(300)
    // How much side a region shows: its columns have started to rise.
    const risen = (key: string) =>
      facesOf(key)
        .filter((f) => !f.getAttribute('stroke'))
        .reduce((n, f) => n + (f.getAttribute('d') ?? '').length, 0)
    // Nigeria is near the middle of the world as drawn, the United States at
    // its western edge: one is rising while the ripple has not reached the other.
    expect(risen('NGA')).toBeGreaterThan(0)
    expect(risen('USA')).toBe(0)
  })

  it('grows nothing under prefers-reduced-motion', async () => {
    await draw()
    const final = settledD('CAN')
    map!.destroy()
    stubReducedMotion(true)
    await draw({}, ENTRANCE)
    expect(settledD('CAN')).toBe(final)
  })

  it('grows nothing past the face budget', async () => {
    await draw()
    const final = settledD('CAN')
    map!.destroy()
    vi.spyOn(PixelColumns.prototype, 'columnFaceCount').mockReturnValue(4200)
    await draw({}, ENTRANCE)
    expect(settledD('CAN')).toBe(final)
    // And the map fades in instead, as one with too many marks for geometry.
    expect(el.classList.contains('apexmaps--enter')).toBe(true)
  })

  it('exports the settled map mid-grow, on screen too', async () => {
    await draw()
    const settled = map!.getSvgString()
    const final = settledD('CAN')
    map!.destroy()
    vi.useFakeTimers()
    await draw({}, ENTRANCE)
    vi.advanceTimersByTime(200)
    expect(settledD('CAN')).not.toBe(final)
    expect(map!.getSvgString()).toBe(settled)
    // Settled on screen as well, and nothing left to play.
    expect(settledD('CAN')).toBe(final)
    vi.advanceTimersByTime(3000)
    expect(settledD('CAN')).toBe(final)
  })
})

describe('the tween', () => {
  const update = (scale: number, extra: Record<string, unknown> = {}) =>
    map!.updateSeries([
      {
        type: 'pixel',
        joinBy: 'iso_a3',
        height: true,
        ...extra,
        data: DATA.map((d) => ({ ...d, value: d.iso_a3 === 'BRA' ? d.value * scale : d.value })),
      },
    ] as never)

  it('tweens a data update from the old heights to the new', async () => {
    vi.useFakeTimers()
    await draw()
    const before = topOf('BRA')
    update(3)
    // Starts where it was.
    expect(topOf('BRA')).toBeCloseTo(before, 1)
    vi.advanceTimersByTime(170)
    const mid = topOf('BRA')
    vi.advanceTimersByTime(1000)
    const after = topOf('BRA')
    expect(after).toBeLessThan(before)
    expect(mid).toBeLessThan(before)
    expect(mid).toBeGreaterThan(after)
  })

  it('settles on exactly what a fresh draw of the new data shows', async () => {
    vi.useFakeTimers()
    await draw()
    update(3)
    vi.advanceTimersByTime(2000)
    const tweened = settledD('BRA')
    map!.destroy()
    await draw({ data: DATA.map((d) => (d.iso_a3 === 'BRA' ? { ...d, value: 60 } : d)) })
    expect(settledD('BRA')).toBe(tweened)
  })

  it('carries on from where the columns are when a second update arrives', async () => {
    vi.useFakeTimers()
    await draw()
    const start = topOf('BRA')
    update(4)
    vi.advanceTimersByTime(170)
    const mid = topOf('BRA')
    update(1)
    // From the frame on screen, not back from the start or the first target.
    expect(topOf('BRA')).toBeCloseTo(mid, 1)
    vi.advanceTimersByTime(2000)
    expect(topOf('BRA')).toBeCloseTo(start, 1)
  })

  it('jumps straight to the new heights under reduced motion', async () => {
    stubReducedMotion(true)
    await draw()
    const before = topOf('BRA')
    update(3)
    expect(topOf('BRA')).toBeLessThan(before - 1)
  })

  it('jumps when animations are off', async () => {
    await draw({}, { chart: { animations: { enabled: false } } })
    const before = topOf('BRA')
    update(3)
    expect(topOf('BRA')).toBeLessThan(before - 1)
  })

  it('jumps past the face budget', async () => {
    await draw()
    const before = topOf('BRA')
    vi.spyOn(PixelColumns.prototype, 'columnFaceCount').mockReturnValue(4200)
    update(3)
    expect(topOf('BRA')).toBeLessThan(before - 1)
  })

  it('keeps every face during a tween and none left empty after it', async () => {
    vi.useFakeTimers()
    await draw()
    const before = new Set(faces())
    update(3)
    for (const face of faces()) expect(before.has(face)).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(faces().every((f) => (f.getAttribute('d') ?? '') !== '')).toBe(true)
  })
})

describe('the lift', () => {
  const over = (face: Element) =>
    face.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
  const out = (face: Element) =>
    face.dispatchEvent(new window.PointerEvent('pointerout', { bubbles: true, relatedTarget: el }))

  it('raises a hovered region above every column, and takes it down on leave', async () => {
    await draw()
    const face = facesOf('BRA')[0]
    over(face)
    const group = lift()!
    expect(group).not.toBeNull()
    // Above every series, and drawn as the region's faces raised.
    expect(group.parentElement!.lastElementChild).toBe(group)
    expect(group.parentElement!.classList.contains('apexmaps-layer-marks')).toBe(true)
    const paths = [...group.querySelectorAll('path')]
    expect(paths.length).toBe(facesOf('BRA').length)
    // The back row's top, six higher than the face it copies.
    const top = paths.find((p) => p.getAttribute('stroke'))!
    const raised = /^M([-\d.]+),([-\d.]+)/.exec(top.getAttribute('d')!)!
    expect(Number(raised[2])).toBeCloseTo(topOf('BRA') - 6, 1)
    out(face)
    expect(lift()).toBeNull()
  })

  it('lets the pointer through to the columns underneath', async () => {
    await draw()
    over(facesOf('BRA')[0])
    expect(lift()!.classList.contains('apexmaps-column-lift')).toBe(true)
    expect(CSS).toMatch(/\.apexmaps-column-lift\s*\{\s*pointer-events:\s*none;/)
    // The faces that answer the pointer are still there, untouched.
    expect(facesOf('BRA').every((f) => f.closest('.apexmaps-column-lift') === null)).toBe(true)
  })

  it('raises a region on keyboard focus, including one lying flat', async () => {
    await draw()
    const mexico = map!.geo!.features.find((f) => f.key === 'MEX')!
    ;(map as unknown as { _focusFeature: (f: unknown) => void })._focusFeature(mexico)
    // Mexico has no data, so no columns; focused, it still rises by the lift.
    const paths = [...lift()!.querySelectorAll('path')]
    expect(paths.length).toBeGreaterThan(0)
    expect(facesOf('MEX')).toHaveLength(0)
  })

  it('is off at lift: 0, and with hover feedback off', async () => {
    await draw({}, { states: { hover: { lift: 0 } } })
    over(facesOf('BRA')[0])
    expect(lift()).toBeNull()
    map!.destroy()
    await draw({}, { states: { hover: { enabled: false } } })
    over(facesOf('BRA')[0])
    expect(lift()).toBeNull()
  })

  it('plays the rise only when the map is animating', async () => {
    await draw()
    over(facesOf('BRA')[0])
    expect(lift()!.classList.contains('is-rising')).toBe(true)
    map!.destroy()
    stubReducedMotion(true)
    await draw()
    over(facesOf('BRA')[0])
    expect(lift()!.classList.contains('is-rising')).toBe(false)
  })

  it('leaves the raised copy out of an export', async () => {
    await draw()
    const clean = map!.getSvgString()
    over(facesOf('BRA')[0])
    expect(lift()).not.toBeNull()
    const markup = map!.getSvgString()
    expect(markup).not.toContain('apexmaps-column-lift')
    expect(clean).not.toContain('apexmaps-column-lift')
  })

  it('follows the columns while they tween under the pointer', async () => {
    vi.useFakeTimers()
    await draw()
    over(facesOf('BRA')[0])
    const first = lift()!.querySelector('path:last-child')!.getAttribute('d')
    map!.updateSeries([
      {
        type: 'pixel',
        joinBy: 'iso_a3',
        height: true,
        data: DATA.map((d) => (d.iso_a3 === 'BRA' ? { ...d, value: 80 } : d)),
      },
    ] as never)
    vi.advanceTimersByTime(80)
    const mid = lift()!.querySelector('path:last-child')!.getAttribute('d')
    vi.advanceTimersByTime(2000)
    const last = lift()!.querySelector('path:last-child')!.getAttribute('d')
    expect(mid).not.toBe(first)
    expect(last).not.toBe(mid)
  })
})

describe('legend muting and selection', () => {
  it('lays a muted class flat and stands it up again, at the tween pace', async () => {
    vi.useFakeTimers()
    await draw()
    const canada = series().scale.classIndex(90)
    expect(facesOf('CAN').length).toBeGreaterThan(0)
    map!.legend!.onToggle(canada, true, 0)
    vi.advanceTimersByTime(2000)
    expect(facesOf('CAN')).toHaveLength(0)
    expect(
      series().elevation!.drawnHeightFor(map!.geo!.features.find((f) => f.key === 'CAN')!),
    ).toBe(0)
    map!.legend!.onToggle(canada, false, 0)
    // Rising, not yet risen.
    vi.advanceTimersByTime(100)
    expect(facesOf('CAN').length).toBeGreaterThan(0)
    vi.advanceTimersByTime(2000)
    expect(facesOf('CAN').every((f) => (f.getAttribute('d') ?? '') !== '')).toBe(true)
  })

  it('keeps a muted class flat across a data update', async () => {
    stubReducedMotion(true)
    await draw()
    const canada = series().scale.classIndex(90)
    map!.legend!.muted.set(0, new Set([canada]))
    map!.legend!.onToggle(canada, true, 0)
    expect(facesOf('CAN')).toHaveLength(0)
    map!.updateSeries([
      { type: 'pixel', joinBy: 'iso_a3', height: true, data: DATA.map((d) => ({ ...d })) },
    ] as never)
    expect(facesOf('CAN')).toHaveLength(0)
    expect(facesOf('BRA').length).toBeGreaterThan(0)
  })

  it('dims the faces of everything not selected', async () => {
    await draw()
    map!.setSelection(['BRA'])
    expect(facesOf('CAN').every((f) => f.classList.contains('is-muted'))).toBe(true)
    expect(facesOf('BRA').some((f) => f.classList.contains('is-muted'))).toBe(false)
    map!.setSelection([])
    expect(faces().some((f) => f.classList.contains('is-muted'))).toBe(false)
  })

  it('dims faces that appear mid-tween with everything else not selected', async () => {
    vi.useFakeTimers()
    await draw({ data: DATA.map((d) => (d.iso_a3 === 'AUS' ? { ...d, value: 0 } : d)) })
    map!.setSelection(['BRA'])
    expect(facesOf('AUS')).toHaveLength(0)
    map!.updateSeries([{ type: 'pixel', joinBy: 'iso_a3', height: true, data: DATA }] as never)
    vi.advanceTimersByTime(100)
    expect(facesOf('AUS').length).toBeGreaterThan(0)
    expect(facesOf('AUS').every((f) => f.classList.contains('is-muted'))).toBe(true)
  })
})

describe('the height key', () => {
  const key = () => el.querySelector<SVGSVGElement>('svg.apexmaps-legend-heights')

  it('adds three reference columns at round values beside the colour key', async () => {
    await draw({ height: { field: 'people', name: 'People' } })
    const svg = key()!
    expect(svg).not.toBeNull()
    expect(svg.getAttribute('role')).toBe('img')
    const labels = [...svg.querySelectorAll('text')].map((t) => t.textContent)
    expect(labels).toEqual(['100', '500', '1,000'])
    expect(svg.getAttribute('aria-label')).toBe('Column heights: 100, 500, 1,000')
    // Titled with the height's own name, not the colour key's.
    const section = svg.closest('.apexmaps-legend-section')!
    expect(section.querySelector('.apexmaps-legend-title')!.textContent).toBe('People')
    // Not interactive.
    expect(section.querySelector('button')).toBeNull()
  })

  it('draws each reference column as tall as that value stands on the map', async () => {
    await draw({ height: { field: 'people', range: [0, 40] } })
    const entries = series().elevation!.heightKey(1)
    const max = series().elevation!.heightScale()!.domain[1]
    for (const entry of entries) expect(entry.height).toBeCloseTo((entry.value / max) * 40, 6)
  })

  it('takes its accessible name from the locale', async () => {
    await draw(
      { height: { field: 'people' } },
      { locale: { heightLegend: 'Hauteur des colonnes : {heights}' } },
    )
    expect(key()!.getAttribute('aria-label')).toMatch(/^Hauteur des colonnes : /)
  })

  it('keeps to the room the key has when the reader zooms in, with rounder values', async () => {
    await draw({ height: { field: 'people' } })
    const at1 = series().elevation!.heightKey(1)
    const at8 = series().elevation!.heightKey(8)
    expect(Math.max(...at8.map((e) => e.height))).toBeLessThanOrEqual(64)
    expect(at8.at(-1)!.value).toBeLessThan(at1.at(-1)!.value)
  })

  it('is drawn again when the reader crosses a zoom level, at the same size', async () => {
    await draw({ height: { field: 'people' } })
    const before = key()!
    const height = before.getAttribute('height')
    map!.camera.jumpTo({ zoom: 4 })
    const after = key()!
    expect(after).not.toBe(before)
    expect(after.getAttribute('height')).toBe(height)
  })

  it('is not drawn for a height lying flat', async () => {
    await draw({}, { geo: { view: { tilt: 0 } } })
    expect(key()).toBeNull()
  })
})

describe('heights from points', () => {
  const POINTS = [
    { name: 'Sao Paulo', lon: -46.63, lat: -23.55, value: 21.6 },
    { name: 'Rio', lon: -43.17, lat: -22.91, value: 13.3 },
    { name: 'Brasilia', lon: -47.88, lat: -15.79, value: 4.7 },
    { name: 'Delhi', lon: 77.21, lat: 28.61, value: 28.5 },
    { name: 'Mumbai', lon: 72.88, lat: 19.08, value: 20 },
    { name: 'Mid-Atlantic', lon: -30, lat: 0, value: 99 },
    { name: 'Nowhere' },
  ]

  const binned = (aggregate?: string) =>
    draw({ height: { data: POINTS, ...(aggregate ? { aggregate } : {}) } })

  it('stands each dot at what was binned onto it, and the rest on the ground', async () => {
    await binned()
    const brazil = map!.geo!.features.find((f) => f.key === 'BRA')!
    // Sum of its three cities.
    expect(series().elevation!.heightFor(brazil)).toBeCloseTo(39.6, 6)
    const runs = [...series().elevation!.columnHeights().entries()].filter(([k]) =>
      k.endsWith(':BRA'),
    )
    const dots = runs.flatMap(([, h]) => [...h])
    const standing = dots.filter((e) => e > 0)
    // Each city on a dot of its own at this spacing; every other dot flat.
    expect(standing.length).toBe(3)
    expect(dots.length).toBeGreaterThan(standing.length)
    // The tallest dot in the world is Delhi's, at the tallest column.
    const tallest = Math.max(
      ...[...series().elevation!.columnHeights().values()].flatMap((h) => [...h]),
    )
    expect(tallest).toBeCloseTo(series().elevation!.heightCap(), 6)
  })

  it('combines the points on a dot with each aggregate', async () => {
    const india = () => map!.geo!.features.find((f) => f.key === 'IND')!
    const cases: [string, number][] = [
      ['sum', 48.5],
      ['count', 2],
      ['mean', 24.25],
      ['min', 20],
      ['max', 28.5],
    ]
    for (const [aggregate, expected] of cases) {
      await binned(aggregate)
      expect(series().elevation!.heightFor(india()), aggregate).toBeCloseTo(expected, 6)
      map!.destroy()
    }
  })

  it('reports the points it could not place', async () => {
    await binned()
    const advice = series().advise().join('\n')
    expect(advice).toMatch(/1 height\.data point\(s\) had no position/)
    expect(advice).toMatch(/1 height\.data point\(s\) are more than a step from any dot/)
  })

  it('reports points missing the number the aggregate needs', async () => {
    await draw({ height: { data: [{ lon: 77.21, lat: 28.61 }], aggregate: 'sum' } })
    expect(series().advise().join('\n')).toMatch(/needs a number from every height\.data point/)
  })

  it('counts a region with no points as zero, and gives it no sum', async () => {
    await binned('count')
    const france = map!.geo!.features.find((f) => f.key === 'FRA')!
    expect(series().elevation!.heightFor(france)).toBe(0)
    map!.destroy()
    await binned()
    expect(
      series().elevation!.heightFor(map!.geo!.features.find((f) => f.key === 'FRA')!),
    ).toBeNull()
  })

  it('names the height and shows it in the tooltip as a measure of its own', async () => {
    await binned()
    expect(series().elevation!.heightIsDistinct).toBe(true)
    expect(series().elevation!.heightLabel()).toBe('sum of points')
    const tip = vi.fn(() => '')
    map!.updateOptions({ tooltip: { formatter: tip } } as never)
    facesOf('BRA')[0]?.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(tip).toHaveBeenCalledWith(expect.objectContaining({ key: 'BRA' }))
    const call = (tip.mock.calls as unknown as [{ height: number }][])[0][0]
    expect(call.height).toBeCloseTo(39.6, 6)
  })

  it('raises the tooltip anchor to the region peak', async () => {
    await binned()
    const brazil = map!.geo!.features.find((f) => f.key === 'BRA')!
    const tallest = Math.max(
      ...[...series().elevation!.columnHeights().entries()]
        .filter(([k]) => k.endsWith(':BRA'))
        .flatMap(([, h]) => [...h]),
    )
    expect(series().elevation!.drawnHeightFor(brazil)).toBeCloseTo(tallest, 6)
  })

  it('ignores per when data is given, and says so', async () => {
    await draw({ height: { data: POINTS, per: 'dot' } })
    expect(map!.warnings.join('\n')).toMatch(/height\.per is ignored when height\.data is given/)
  })
})
