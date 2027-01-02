// @vitest-environment jsdom
/**
 * Height as an encoding, stage three: the spike series.
 *
 * Flat spikes first, which are free: placed exactly as bubbles are, painted
 * back to front, linear, screen-sized, found by the pointer and by proximity
 * along their length, keyed and described. Then radial spikes on a globe,
 * which are licensed: the tip an exact radial scaling of the base, far spikes
 * drawn only where they clear the limb and clipped outside the disc, near
 * spikes far to near, and batching past two thousand rows. Last, a pixel map
 * with height on a globe, which stands its dots up as radial spikes.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ApexMaps from '../src/ApexMaps'
import { BubbleSeries } from '../src/series/Bubble'
import { BATCH_ITEMS, SpikeSeries } from '../src/elevation/Spike'
import { PixelColumns } from '../src/elevation/PixelColumns'
import { PixelSeries } from '../src/series/Pixel'
import { regionAnchor } from '../src/geo/Placement'

const WORLD = JSON.parse(
  readFileSync(resolve(process.cwd(), 'geo/world-countries-110m.json'), 'utf8'),
)

const RAD = Math.PI / 180

let el: HTMLElement
let map: ApexMaps | null

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy()
  map = null
  el.remove()
  vi.unstubAllGlobals()
})

const CITIES = [
  { name: 'Tokyo', lon: 139.69, lat: 35.69, value: 37 },
  { name: 'Delhi', lon: 77.21, lat: 28.61, value: 31 },
  { name: 'Shanghai', lon: 121.47, lat: 31.23, value: 27 },
  { name: 'Sao Paulo', lon: -46.63, lat: -23.55, value: 22 },
  { name: 'Mexico City', lon: -99.13, lat: 19.43, value: 21.8 },
  { name: 'Cairo', lon: 31.24, lat: 30.04, value: 21 },
  { name: 'Lagos', lon: 3.38, lat: 6.52, value: 14 },
  { name: 'New York', lon: -74.0, lat: 40.71, value: 18.8 },
  { name: 'Moscow', lon: 37.62, lat: 55.76, value: 12.5 },
  { name: 'Sydney', lon: 151.21, lat: -33.87, value: 5.3 },
]

const COUNTRIES = [
  { iso_a3: 'USA', value: 10 },
  { iso_a3: 'BRA', value: 20 },
  { iso_a3: 'IND', value: 30 },
  { iso_a3: 'CHN', value: 45 },
  { iso_a3: 'AUS', value: 40 },
]

async function draw(series: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  const { geo, ...rest } = options
  map = new ApexMaps(el, {
    chart: { width: 900, height: 460, animations: { enabled: false } },
    geo: { map: WORLD, ...((geo as object) ?? {}) },
    series: [{ type: 'spike', data: CITIES, ...series }],
    ...rest,
  } as never)
  await map.render()
  return map
}

const spikeSeries = () => map!.series.find((s) => s instanceof SpikeSeries) as SpikeSeries
const spikeEls = (which: 'near' | 'far' | 'all' = 'all') => [
  ...el.querySelectorAll<SVGGElement>(
    which === 'all' ? 'g.apexmaps-spike' : `g.apexmaps-spikes-${which} > g.apexmaps-spike`,
  ),
]
const spikeEl = (key: string) =>
  el.querySelector<SVGGElement>(`g.apexmaps-spike[data-key="${key}"]`)

/** Where a spike's group is translated to: its base, on screen. */
function baseOf(g: Element): [number, number] {
  const m = /translate\(([-\d.e]+),([-\d.e]+)\)/.exec(g.getAttribute('transform') ?? '')
  return m ? [Number(m[1]), Number(m[2])] : [NaN, NaN]
}

/** The three corners of a spike's whole outline, relative to its base: left, tip, right. */
function cornersOf(g: Element): [number, number][] {
  const d = g.querySelector('.apexmaps-spike-lit')?.getAttribute('d') ?? ''
  return [...d.matchAll(/[ML]([-\d.e]+),([-\d.e]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
}

const used = () => [...(map as unknown as { _premiumUsed: Set<string> })._premiumUsed].sort()

// --- flat spikes ----------------------------------------------------------------

describe('flat spikes', () => {
  it('stands one spike on every row with a position', async () => {
    await draw()
    expect(spikeEls()).toHaveLength(CITIES.length)
    expect(map!.warnings.filter((w) => w.includes('spike'))).toEqual([])
  })

  it('places rows exactly where a bubble series places them, by lon/lat and by join', async () => {
    const data = [...CITIES, ...COUNTRIES]
    map = new ApexMaps(el, {
      chart: { width: 900, height: 460, animations: { enabled: false } },
      geo: { map: WORLD },
      series: [
        { type: 'spike', data, joinBy: 'iso_a3' },
        { type: 'bubble', data, joinBy: 'iso_a3' },
      ],
    } as never)
    await map.render()
    const spikes = map.series[0] as SpikeSeries
    const bubbles = map.series[1] as BubbleSeries
    expect(spikes.items).toHaveLength(data.length)
    for (const item of spikes.items) {
      const bubble = bubbles.items.find((b) => b.datum === item.datum)!
      expect(item.lonLat).toEqual(bubble.lonLat)
      expect(item.world).toEqual(bubble.world)
    }
  })

  it('reports rows with no position, as a bubble does', async () => {
    await draw({ data: [...CITIES, { name: 'Nowhere', value: 3 }] })
    expect(map!.warnings.some((w) => /1 spike datum\(s\) had no position/.test(w))).toBe(true)
  })

  it('paints back to front: bases never move up the screen along the paint order', async () => {
    await draw()
    const ys = spikeEls('near').map((g) => baseOf(g)[1])
    expect(ys.length).toBe(CITIES.length)
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1])
  })

  it('is linear by default, with the tallest at 15% of the plot’s shorter side', async () => {
    await draw()
    const length = (name: string) => -cornersOf(spikeEl(name)!)[1][1]
    const cap = 0.15 * 460
    expect(length('Tokyo')).toBeCloseTo(cap, 1)
    expect(length('Sydney') / length('Tokyo')).toBeCloseTo(5.3 / 37, 2)
    expect(spikeSeries().heightScale.type).toBe('linear')
  })

  it('takes an explicit range and width', async () => {
    await draw({ height: { range: [0, 100] }, width: 10 })
    const [left, tip, right] = cornersOf(spikeEl('Tokyo')!)
    expect(tip).toEqual([0, -100])
    expect(left).toEqual([-5, 0])
    expect(right).toEqual([5, 0])
  })

  it('draws a whole spike in the exact colour and shades its right-hand half', async () => {
    await draw({ color: '#3366cc' })
    const g = spikeEl('Delhi')!
    const lit = g.querySelector('.apexmaps-spike-lit')!
    const shade = g.querySelector('.apexmaps-spike-shade')!
    expect(lit.getAttribute('fill')).toBe('#3366cc')
    expect(shade.getAttribute('fill')).not.toBe('#3366cc')
    // The shaded half runs from the middle of the base to the tip and the right corner.
    const d = shade.getAttribute('d')!
    expect(d.startsWith('M0,0L0,')).toBe(true)
  })

  it('keeps its size on screen as the reader zooms, and moves with the ground', async () => {
    await draw()
    const g = spikeEl('Cairo')!
    const before = g.querySelector('.apexmaps-spike-lit')!.getAttribute('d')
    const world = spikeSeries().items.find((i) => i.key === 'Cairo')!.world!
    map!.viewport.camera = { k: 2, x: -200, y: -100 }
    map!.renderer!.applyCamera()
    expect(g.querySelector('.apexmaps-spike-lit')!.getAttribute('d')).toBe(before)
    const [sx, sy] = map!.viewport.worldToScreen(world)
    const [bx, by] = baseOf(g)
    expect(bx).toBeCloseTo(sx, 1)
    expect(by).toBeCloseTo(sy, 1)
  })

  it('is free, on a flat map and standing up on a globe', async () => {
    await draw()
    expect(used()).toEqual([])
    expect(el.querySelector('.apexmaps-watermark')).toBeNull()
    map!.destroy()
    await draw({}, { geo: { projection: 'orthographic' } })
    expect(used()).toEqual([])
    expect(el.querySelector('.apexmaps-watermark')).toBeNull()
  })

  it('answers the pointer on either half, and points its tooltip at the tip', async () => {
    await draw()
    const hovered: string[] = []
    map!.on('markHover', (p: { key?: string }) => hovered.push(String(p.key)))
    const g = spikeEl('Delhi')!
    g.querySelector('.apexmaps-spike-shade')!.dispatchEvent(
      new MouseEvent('pointerover', { bubbles: true }),
    )
    expect(hovered).toEqual(['Delhi'])
    const tooltip = el.querySelector<HTMLElement>('.apexmaps-tooltip')!
    expect(tooltip.textContent).toContain('Delhi')
    // Crossing to the other half of the same spike is not leaving it.
    g.querySelector('.apexmaps-spike-lit')!.dispatchEvent(
      new MouseEvent('pointerover', {
        bubbles: true,
        relatedTarget: g.querySelector('.apexmaps-spike-shade'),
      }),
    )
    expect(hovered).toEqual(['Delhi'])
    const mark = (
      map as unknown as { _markAt: (el: Element) => { anchor?: [number, number] } }
    )._markAt(g)
    const [bx, by] = baseOf(g)
    const [, tip] = cornersOf(g)
    const anchor = map!.viewport.worldToScreen(mark.anchor!)
    expect(anchor[0]).toBeCloseTo(bx + tip[0], 1)
    expect(anchor[1]).toBeCloseTo(by + tip[1], 1)
  })

  it('tints both halves on hover and restores them after', async () => {
    await draw({ color: '#3366cc' })
    const g = spikeEl('Delhi')!
    const lit = g.querySelector('.apexmaps-spike-lit')!
    g.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    expect(lit.getAttribute('fill')).not.toBe('#3366cc')
    g.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }))
    expect(lit.getAttribute('fill')).toBe('#3366cc')
  })

  it('finds a spike by proximity along its length, not only at its base', async () => {
    await draw({ height: { range: [0, 120] } })
    const item = spikeSeries().items.find((i) => i.key === 'Tokyo')!
    const [bx, by] = map!.viewport.worldToScreen(item.world!)
    // Beside the middle of the spike, 60px above its base and 8px to the side.
    const resolve = (
      map as unknown as { _resolveNearest: (p: [number, number]) => { key: string } | null }
    )._resolveNearest.bind(map)
    expect(resolve([bx + 8, by - 60])?.key).toBe('Tokyo')
    // The same offset below the base is as far from the base, and further from the spike.
    const below = resolve([bx + 8, by + 60])
    expect(below?.key ?? null).not.toBe('Tokyo')
  })

  it('keys its lengths with reference spikes, not interactive, named by the locale', async () => {
    await draw({ name: 'Population (m)' })
    const key = el.querySelector('svg.apexmaps-legend-spikes')!
    expect(key).not.toBeNull()
    expect(key.getAttribute('aria-label')).toMatch(/^Spike heights: /)
    expect(key.querySelectorAll('text')).toHaveLength(3)
    expect(key.closest('button')).toBeNull()
    map!.destroy()
    await draw({ name: 'x' }, { locale: { spikeLegend: 'Pics : {heights}' } })
    expect(el.querySelector('svg.apexmaps-legend-spikes')!.getAttribute('aria-label')).toMatch(
      /^Pics : /,
    )
  })

  it('colours by a scale and hides a class muted in the legend', async () => {
    await draw({ colorScale: { type: 'quantize', classes: 3 } })
    const before = spikeEls().length
    const button = el.querySelector<HTMLElement>('.apexmaps-legend-item')!
    button.click()
    expect(spikeEls().length).toBeLessThan(before)
    button.click()
    expect(spikeEls().length).toBe(before)
  })

  it('steps the unselected spikes back when some are selected', async () => {
    await draw()
    map!.setSelection(['Tokyo'])
    expect(spikeEl('Tokyo')!.classList.contains('is-muted')).toBe(false)
    expect(spikeEl('Delhi')!.classList.contains('is-muted')).toBe(true)
  })

  it('is described as a map of points, and tabulated by row', async () => {
    await draw({ name: 'Population' }, { a11y: { dataTable: true } })
    const desc = el.querySelector('svg.apexmaps-svg desc')?.textContent ?? ''
    expect(desc).toMatch(/^Spike map of 10 points/)
    expect(desc).toContain('Tokyo at 37')
    const rows = el.querySelectorAll('table tbody tr')
    expect(rows.length).toBe(CITIES.length)
  })

  it('advises on negatives and on a square-root height', async () => {
    await draw({
      data: [...CITIES, { name: 'Debt', lon: 0, lat: 0, value: -4 }],
      height: { scale: 'sqrt' },
    })
    const notes = spikeSeries().advise().join('\n')
    expect(notes).toMatch(/negatives/)
    expect(notes).toMatch(/'sqrt' scale/)
  })
})

// --- radial spikes on a globe ---------------------------------------------------

/** Points every 15 degrees over the whole sphere, so some are always behind it. */
const SPHERE_POINTS = (() => {
  const out: { name: string; lon: number; lat: number; value: number }[] = []
  for (let lat = -75; lat <= 75; lat += 15) {
    for (let lon = -180; lon < 180; lon += 15) {
      out.push({ name: `${lon},${lat}`, lon, lat, value: 1 + ((lon + 180 + (lat + 90) * 3) % 50) })
    }
  }
  return out
})()

async function globe(series: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  return draw(
    { data: SPHERE_POINTS, direction: 'radial', ...series },
    {
      geo: { projection: 'orthographic' },
      interaction: { rotate: { inertia: false } },
      ...options,
    },
  )
}

/** The cosine of a place's angle from the centre of the view. */
function depthOf(lonLat: [number, number]): number {
  const [cl, cp] = map!.viewport.subObserver()
  return (
    Math.sin(cp * RAD) * Math.sin(lonLat[1] * RAD) +
    Math.cos(cp * RAD) * Math.cos(lonLat[1] * RAD) * Math.cos((lonLat[0] - cl) * RAD)
  )
}

describe('radial spikes', () => {
  it('is licensed as elevation on a globe, and stays free standing up', async () => {
    await globe()
    expect(spikeSeries().direction).toBe('radial')
    expect(used()).toEqual(['elevation'])
    map!.destroy()
    await globe({ direction: 'up' })
    expect(used()).toEqual([])
  })

  it('is not gated on a hidden series', async () => {
    await globe({ visible: false })
    expect(used()).toEqual([])
  })

  it('falls back to standing up off a globe, with a warning and no gate', async () => {
    await draw({ direction: 'radial' })
    expect(spikeSeries().direction).toBe('up')
    expect(map!.warnings.some((w) => /direction: 'radial'.*drawing them 'up'/.test(w))).toBe(true)
    expect(used()).toEqual([])
  })

  it('defaults to 35% of the radius and a 6px base', async () => {
    await globe()
    const r = map!.viewport.projection!.scale()
    expect(spikeSeries().heightCap()).toBeCloseTo(0.35 * r, 6)
    expect(spikeSeries().width).toBe(6)
  })

  it('stands each tip at c + (1 + h)(base - c), h the length over the radius on screen', async () => {
    await globe()
    const series = spikeSeries()
    const disc = series.disc()!
    const k = map!.viewport.camera.k
    let checked = 0
    for (const g of spikeEls('near')) {
      const item = series.items[Number(g.dataset.item)]
      const h = item.length! / (disc.r * k)
      const [cx, cy] = map!.viewport.worldToScreen([disc.cx, disc.cy])
      const [bx, by] = baseOf(g)
      const [, tip] = cornersOf(g)
      expect(bx + tip[0]).toBeCloseTo(cx + (1 + h) * (bx - cx), 1)
      expect(by + tip[1]).toBeCloseTo(cy + (1 + h) * (by - cy), 1)
      checked++
    }
    expect(checked).toBeGreaterThan(20)
  })

  it('draws a spike behind the globe only when it clears the limb, in the clipped group', async () => {
    await globe({ height: { range: [0, 120] } })
    const series = spikeSeries()
    const disc = series.disc()!
    const k = map!.viewport.camera.k
    const far = new Set(spikeEls('far').map((g) => Number(g.dataset.item)))
    const near = new Set(spikeEls('near').map((g) => Number(g.dataset.item)))
    let behind = 0
    series.items.forEach((item, i) => {
      const depth = depthOf(item.lonLat)
      if (depth >= 0) {
        expect(far.has(i)).toBe(false)
        return
      }
      behind++
      const sinC = Math.sqrt(1 - depth * depth)
      const clears = (1 + item.length! / (disc.r * k)) * sinC > 1
      expect(far.has(i), `${item.key}`).toBe(clears)
      expect(near.has(i)).toBe(false)
    })
    expect(behind).toBeGreaterThan(50)
    expect(far.size).toBeGreaterThan(0)
    expect(far.size).toBeLessThan(behind)
  })

  it('clips the far spikes to the outside of the disc, even-odd, and exports the clip', async () => {
    await globe({ height: { range: [0, 120] } })
    const group = el.querySelector('g.apexmaps-spikes-far')!
    const ref = /url\(#([^)]+)\)/.exec(group.getAttribute('clip-path') ?? '')
    expect(ref).not.toBeNull()
    const clip = el.querySelector(`defs clipPath#${ref![1]}`)!
    expect(clip.getAttribute('clipPathUnits')).toBe('userSpaceOnUse')
    const path = clip.querySelector('path')!
    expect(path.getAttribute('clip-rule')).toBe('evenodd')
    const r = spikeSeries().disc()!.r * map!.viewport.camera.k
    expect(path.getAttribute('d')).toContain(`A${Math.round(r * 100) / 100},`)
    const svg = map!.getSvgString()
    expect(svg).toContain(`<clipPath id="${ref![1]}"`)
    expect(svg).toContain(`clip-path="url(#${ref![1]})"`)
  })

  it('paints the near spikes far to near, after every far spike', async () => {
    await globe()
    const depths = spikeEls('near').map((g) =>
      depthOf(spikeSeries().items[Number(g.dataset.item)].lonLat),
    )
    for (let i = 1; i < depths.length; i++) expect(depths[i]).toBeGreaterThanOrEqual(depths[i - 1])
    const group = el.querySelector('g.apexmaps-spikes[data-series="s0"]')!
    expect(group.firstElementChild!.classList.contains('apexmaps-spikes-far')).toBe(true)
  })

  it('moves spikes between the far and near groups as the globe turns', async () => {
    await globe({ height: { range: [0, 120] } })
    const nearBefore = new Set(spikeEls('near').map((g) => g.dataset.key))
    map!.rotateTo([-120, -10, 0])
    const nearAfter = new Set(spikeEls('near').map((g) => g.dataset.key))
    expect([...nearAfter].some((k) => !nearBefore.has(k))).toBe(true)
    for (const g of spikeEls('near')) {
      expect(depthOf(spikeSeries().items[Number(g.dataset.item)].lonLat)).toBeGreaterThanOrEqual(0)
    }
  })

  it('finds a far spike by the part of it that stands past the limb', async () => {
    // One spike facing the reader and one 10 degrees past the limb, tall
    // enough to clear it.
    await globe({
      data: [
        { name: 'front', lon: 0, lat: 0, value: 1 },
        { name: 'behind', lon: 100, lat: 0, value: 1 },
      ],
      height: { range: [0, 120] },
    })
    const g = spikeEl('behind')!
    expect(g.parentElement!.classList.contains('apexmaps-spikes-far')).toBe(true)
    const [bx, by] = baseOf(g)
    const [, tip] = cornersOf(g)
    const resolve = (
      map as unknown as { _resolveNearest: (p: [number, number]) => { key: string } | null }
    )._resolveNearest.bind(map)
    // Just below the tip, well outside the disc.
    expect(resolve([bx + tip[0] * 0.95, by + tip[1] * 0.95])?.key).toBe('behind')
    // Its hidden base, behind the disc, is not where it is found from: the
    // segment starts at the limb.
    const segment = spikeSeries().segments(map!.viewport.camera.k)[0]
    const disc = spikeSeries().disc()!
    expect(Math.hypot(segment.from[0] - disc.cx, segment.from[1] - disc.cy)).toBeCloseTo(disc.r, 6)
  })

  it('works out again which far spikes clear the limb when the zoom changes', async () => {
    await globe({ height: { range: [0, 120] } })
    const before = spikeEls('far').length
    map!.viewport.camera = { k: 3, x: -900, y: -460 }
    ;(map as unknown as { _onCameraChange: () => void })._onCameraChange()
    expect(spikeEls('far').length).toBeLessThan(before)
  })

  it(`batches past ${BATCH_ITEMS} rows, lets the pointer through, and finds spikes by proximity`, async () => {
    const data: { lon: number; lat: number; value: number }[] = []
    for (let i = 0; i < BATCH_ITEMS + 100; i++) {
      data.push({ lon: -180 + ((i * 7.3) % 360), lat: -80 + ((i * 3.1) % 160), value: 1 + (i % 9) })
    }
    await globe({ data, height: { range: [0, 60] } })
    expect(spikeSeries().batched).toBe(true)
    expect(spikeEls()).toHaveLength(0)
    const batches = el.querySelectorAll('path.apexmaps-spike-batch')
    expect(batches.length).toBeGreaterThan(0)
    expect(batches.length).toBeLessThanOrEqual(4 * 8)
    const segments = spikeSeries().segments(map!.viewport.camera.k)
    const s = segments[segments.length - 1]
    const mid = map!.viewport.worldToScreen([(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2])
    const resolve = (
      map as unknown as { _resolveNearest: (p: [number, number]) => { key: string } | null }
    )._resolveNearest.bind(map)
    expect(resolve(mid)?.key).toBe(spikeSeries().items[s.item].key)
  })

  it('advises when many spikes facing the reader show under half their length', async () => {
    // Centred on the data, which is where a spike points at the reader.
    await globe(
      { data: CITIES },
      { geo: { projection: { name: 'orthographic', rotate: [-100, -25] } } },
    )
    const advice = spikeSeries().advise().join('\n')
    expect(advice).toMatch(
      /\b2 of the \d+ radial spikes facing the reader show less than half their length/,
    )
    expect(advice).not.toMatch(/ of \d+ of /)
    map!.destroy()
    // Standing up, the same view says nothing of the sort.
    await globe(
      { data: CITIES, direction: 'up' },
      { geo: { projection: { name: 'orthographic', rotate: [-100, -25] } } },
    )
    expect(spikeSeries().advise()).toEqual([])
  })

  it('keeps the globe when a height.range is longer than the plot leaves room for, and says so', async () => {
    await globe({ direction: 'up' })
    const flat = map!.viewport.projection!.scale()
    map!.destroy()
    await globe({ height: { range: [0, 250] } })
    const r = map!.viewport.projection!.scale()
    // The room round the disc is held to 30% of the plot's shorter side (138px
    // of 460), so the globe keeps most of its size instead of shrinking to a
    // point with every spike fanning out of it.
    expect(r).toBeGreaterThan(70)
    expect(spikeSeries().heightCap()).toBeCloseTo(138, 6)
    // The tallest spike, standing its whole length at the limb, still reaches
    // no further than the flat globe's edge, which the fit kept in the plot.
    expect(r + spikeSeries().heightCap()).toBeLessThanOrEqual(flat + 0.5)
    expect(spikeEls('near').length).toBeGreaterThan(20)
    expect(
      map!.warnings.some((w) => /height\.range 250 .*the tallest spike is drawn at 138px/.test(w)),
    ).toBe(true)
  })

  it('holds the automatic tallest to the same room on a globe fitted to a region', async () => {
    // Fitted to Europe the globe's radius is many times the plot, and 35% of
    // it would leave the fit no room for the globe at all.
    const view = { geo: { projection: 'orthographic', view: { fit: [-10, 35, 30, 60] } } }
    await globe({ direction: 'up' }, view)
    const flat = map!.viewport.projection!.scale()
    map!.destroy()
    await globe({}, view)
    const r = map!.viewport.projection!.scale()
    // About a third of the flat radius: the 138px room is taken from a 460px
    // plot on every side, and the region is fitted into what is left.
    expect(r).toBeGreaterThan(0.3 * flat)
    expect(spikeSeries().heightCap()).toBeLessThanOrEqual(138 + 1e-6)
    expect(spikeEls('near').length).toBeGreaterThan(5)
  })

  it('does not warn about a radial range that fits', async () => {
    await globe({ height: { range: [0, 120] } })
    expect(spikeSeries().heightCap()).toBe(120)
    expect(map!.warnings.filter((w) => /height\.range/.test(w))).toEqual([])
  })

  it('holds a spike standing up to half the plot, and says so', async () => {
    await draw({ height: { range: [0, 2000] } })
    expect(spikeSeries().heightCap()).toBeCloseTo(230, 6)
    expect(
      map!.warnings.some((w) => /height\.range 2000 .*the tallest spike is drawn at 230px/.test(w)),
    ).toBe(true)
  })
})

// --- a pixel map with height on a globe -----------------------------------------

describe('pixel height on a globe', () => {
  const REGIONS = [
    { iso_a3: 'USA', value: 10 },
    { iso_a3: 'CAN', value: 90 },
    { iso_a3: 'BRA', value: 20 },
    { iso_a3: 'RUS', value: 50 },
    { iso_a3: 'AUS', value: 40 },
    { iso_a3: 'IND', value: 30 },
    { iso_a3: 'CHN', value: 45 },
  ]

  async function pixelGlobe(series: Record<string, unknown> = {}, rotate = [100, -30]) {
    map = new ApexMaps(el, {
      chart: { width: 900, height: 460, animations: { enabled: false } },
      geo: { map: WORLD, projection: { name: 'orthographic', rotate } },
      interaction: { rotate: { inertia: false } },
      series: [
        { type: 'pixel', joinBy: 'iso_a3', data: REGIONS, spacing: 4, height: true, ...series },
      ],
    } as never)
    await map.render()
    return map
  }

  // The series' height half, from the elevation module.
  const pixel = () => (map!.series[0] as PixelSeries).elevation as PixelColumns
  const columnFaces = () => [...el.querySelectorAll<SVGPathElement>('path.apexmaps-column')]

  it('stands each dot up as a radial spike, not as a column', async () => {
    await pixelGlobe()
    expect(pixel().radial).toBe(true)
    expect(map!.viewport.tilt).toBe(0)
    const specs = pixel().columnFaces()
    expect(specs.length).toBeGreaterThan(0)
    expect(new Set(specs.map((f) => f.face))).toEqual(new Set(['spike', 'shade']))
    // Every outline is triangles and nothing else.
    for (const face of columnFaces()) {
      expect(face.getAttribute('d')).toMatch(/^(M[-\d.]+,[-\d.]+(L[-\d.]+,[-\d.]+){2}Z)+$/)
    }
    expect(used()).toEqual(['elevation', 'pixelMap'])
  })

  it('scales each tip out from the centre of the disc by 1 + height / radius', async () => {
    await pixelGlobe()
    const series = pixel()
    const disc = series.disc()!
    const canada = map!.geo!.features.find((f) => f.key === 'CAN')!
    const e = series.drawnHeightFor(canada)
    expect(e).toBeCloseTo(series.heightCap(), 6)
    const spike = series
      .columnFaces()
      .find((f) => f.featureKey === 'CAN' && f.face === 'spike' && !f.far)!
    const corners = [...spike.d.matchAll(/[ML]([-\d.]+),([-\d.]+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ])
    const shade = series
      .columnFaces()
      .find((f) => f.featureKey === 'CAN' && f.face === 'shade' && !f.far)!
    const base = [...shade.d.matchAll(/M([-\d.]+),([-\d.]+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ])
    // The first spike: its base is where its shaded half starts, its tip the second corner.
    const [bx, by] = base[0]
    const [tx, ty] = corners[1]
    const h = e / disc.r
    expect(tx).toBeCloseTo(disc.cx + (1 + h) * (bx - disc.cx), 2)
    expect(ty).toBeCloseTo(disc.cy + (1 + h) * (by - disc.cy), 2)
  })

  it('defaults to 35% of the radius, and fits the globe with room for it round the disc', async () => {
    await pixelGlobe({ height: undefined })
    const flat = map!.viewport.projection!.scale()
    map!.destroy()
    await pixelGlobe()
    const r = map!.viewport.projection!.scale()
    expect(pixel().heightCap()).toBeCloseTo(0.35 * r, 6)
    // A spike standing its whole length at the limb reaches no further than
    // the flat globe's own edge did, which the fit kept inside the plot.
    expect(r).toBeLessThan(0.8 * flat)
    expect(r + pixel().heightCap()).toBeLessThanOrEqual(flat + 0.5)
  })

  it('keeps the globe when a height.range is longer than the plot leaves room for, and says so', async () => {
    await pixelGlobe({ height: undefined })
    const flat = map!.viewport.projection!.scale()
    map!.destroy()
    await pixelGlobe({ height: { range: [0, 250] } })
    const r = map!.viewport.projection!.scale()
    expect(r).toBeGreaterThan(70)
    expect(pixel().heightCap()).toBeCloseTo(138, 6)
    expect(r + pixel().heightCap()).toBeLessThanOrEqual(flat + 0.5)
    expect(columnFaces().length).toBeGreaterThan(0)
    const said = map!.warnings.filter((w) => /height\.range 250/.test(w))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/the tallest spike is drawn at 138px/)
  })

  it('leaves room round the disc on a screen grid, which a globe draws on the geo grid', async () => {
    await pixelGlobe()
    const geoGrid = map!.viewport.projection!.scale()
    map!.destroy()
    await pixelGlobe({ grid: 'screen' })
    expect(pixel().radial).toBe(true)
    expect(map!.viewport.projection!.scale()).toBeCloseTo(geoGrid, 6)
    expect(pixel().heightCap()).toBeCloseTo(0.35 * geoGrid, 6)
  })

  it('refits when updateOptions switches height on for a screen grid on a globe', async () => {
    await pixelGlobe({ grid: 'screen', height: undefined })
    const flat = map!.viewport.projection!.scale()
    await map!.updateOptions({
      series: [
        {
          type: 'pixel',
          joinBy: 'iso_a3',
          data: REGIONS,
          spacing: 4,
          grid: 'screen',
          height: true,
        },
      ],
    } as never)
    const r = map!.viewport.projection!.scale()
    expect(r).toBeLessThan(0.8 * flat)
    expect(r + pixel().heightCap()).toBeLessThanOrEqual(flat + 0.5)
  })

  it('clips the spikes behind the globe to the outside of the disc, and exports the clip', async () => {
    await pixelGlobe()
    const far = el.querySelector('g.apexmaps-columns > g.apexmaps-columns-far')!
    expect(far).not.toBeNull()
    expect(far.querySelectorAll('path.apexmaps-column').length).toBeGreaterThan(0)
    const ref = /url\(#([^)]+)\)/.exec(far.getAttribute('clip-path') ?? '')![1]
    const clip = el.querySelector(`defs clipPath#${ref}`)!
    expect(clip.querySelector('path')!.getAttribute('clip-rule')).toBe('evenodd')
    // World space: the disc at its world radius, whatever the camera.
    const r = pixel().disc()!.r
    expect(clip.querySelector('path')!.getAttribute('d')).toContain(
      `A${Math.round(r * 100) / 100},`,
    )
    expect(map!.getSvgString()).toContain(`clip-path="url(#${ref})"`)
  })

  it('orders regions far to near, and keeps their heights as the globe turns', async () => {
    await pixelGlobe()
    const before = pixel().columnHeights()
    map!.rotateTo([-60, -20, 0])
    const after = pixel().columnHeights()
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort())
    for (const [key, h] of after) expect([...h]).toEqual([...before.get(key)!])
    // Regions in document order, near side, run from the one furthest round
    // the globe to the one nearest the centre of the view (India, at this turn).
    const order = columnFaces()
      .filter((f) => !f.closest('.apexmaps-columns-far'))
      .map((f) => f.dataset.key)
      .filter((k, i, all) => all.indexOf(k) === i)
    const depths = order.map((key) =>
      depthOf(regionAnchor(map!.geo!.features.find((f) => f.key === key)!.geometry)),
    )
    expect(order.length).toBeGreaterThan(2)
    expect(depths[depths.length - 1]).toBe(Math.max(...depths))
    expect(depths[0]).toBe(Math.min(...depths))
  })

  it('answers the pointer on a spike as its region', async () => {
    await pixelGlobe()
    const hovered: string[] = []
    map!.on('featureHover', (p: { key?: string }) => hovered.push(String(p.key)))
    const face = columnFaces().find(
      (f) => f.dataset.key === 'CAN' && !f.closest('.apexmaps-columns-far'),
    )!
    face.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    expect(hovered).toEqual(['CAN'])
  })

  it('keys the spikes at the limb', async () => {
    await pixelGlobe()
    const key = el.querySelector('svg.apexmaps-legend-spikes')!
    expect(key).not.toBeNull()
    const title = key.closest('.apexmaps-legend-section, .apexmaps-legend')?.textContent ?? ''
    expect(title).toMatch(/at the limb/)
  })
})
