// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LicenseManager } from 'apex-commons'
import ApexMaps from '../src/ApexMaps'
import { installModule, MODULE_CONTRACT, MODULE_SLOT } from '../src/modules/contract'
import type { ApexMapsModule, ModuleName } from '../src/modules/contract'
import type { ElevationHost, ElevationModule, ElevationRuntime } from '../src/modules/hosts'
import { resetModules } from '../src/modules/registry'
import type { PremiumFeature } from '../src/core/premium'
import type { ApexMapsOptions } from '../src/types'
import { story } from '../src/story'
import { elevation } from '../src/elevation'
import { ColumnMotion } from '../src/elevation/ColumnMotion'
import { PixelSeries } from '../src/series/Pixel'

/**
 * The elevation module (`apexmaps/elevation`) on a map: what a map draws
 * without it (flat dots, no automatic tilt, spike series skipped, a note that
 * says what to load, no gate), picking it up in either order, registering it
 * twice, a copy built for another contract, and that it leaves no frame
 * behind when the map goes mid-grow.
 *
 * The setup file registers both modules for every test file; each test here
 * starts from an empty slot and puts the setup's registration back after.
 */

function box(key: string, name: string, lon: number) {
  return {
    type: 'Feature',
    properties: { iso_a3: key, name },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon, 0],
          [lon + 8, 0],
          [lon + 8, 8],
          [lon, 8],
          [lon, 0],
        ],
      ],
    },
  }
}

const GEO = {
  type: 'FeatureCollection',
  features: [box('AAA', 'Alpha', 0), box('BBB', 'Bravo', 12), box('CCC', 'Charlie', 24)],
}

const DATA = [
  { key: 'AAA', value: 1 },
  { key: 'BBB', value: 5 },
  { key: 'CCC', value: 9 },
]

const PIXEL = { type: 'pixel', spacing: 1, data: DATA, height: true }
const SPIKE = { type: 'spike', data: [{ lon: 4, lat: 4, value: 3, name: 'Here' }] }

function options(series: Record<string, unknown>[] = [PIXEL], rest: Record<string, unknown> = {}) {
  return {
    geo: { map: GEO },
    series,
    ...rest,
    chart: { width: 800, height: 400, ...(rest.chart as object) },
  } as unknown as ApexMapsOptions
}

interface Internals {
  _attached: Map<ModuleName, ApexMapsModule<ModuleName, any, any>>
  _elevationRuntime: ElevationRuntime | null
  _configPremium(): PremiumFeature[]
}
const internals = (map: ApexMaps) => map as unknown as Internals

const WATERMARK = '[data-apexcharts-watermark]'
const IMPORT_LINE = "import { elevation } from 'apexmaps/elevation'; ApexMaps.use(elevation)"
const HEIGHT_NOTE = 'series 0 (pixel) has height, but the elevation module is not registered'
const SPIKE_NOTE = 'is a spike series, but the elevation module is not registered'

function host(): HTMLElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(el)
  return el
}

let maps: ApexMaps[] = []
function make(opts: ApexMapsOptions = options(), el = host()): ApexMaps {
  const map = new ApexMaps(el, opts)
  maps.push(map)
  return map
}

/** A copy of the elevation module under another identity that counts its attaches. */
function counted(contract = MODULE_CONTRACT, version = '0.0.1') {
  const calls: ElevationHost[] = []
  const module: ElevationModule = Object.freeze({
    ...elevation,
    contract,
    version,
    attach(h: ElevationHost) {
      calls.push(h)
      return elevation.attach(h)
    },
  })
  return { module, calls }
}

const faces = (map: ApexMaps) => map.element.querySelectorAll('path.apexmaps-column')
const spikes = (map: ApexMaps) => map.element.querySelectorAll('g.apexmaps-spike')
const pixel = (map: ApexMaps) => map.series.find((s) => s instanceof PixelSeries) as PixelSeries

beforeEach(() => {
  resetModules()
  LicenseManager.setLicense('')
})
afterEach(() => {
  for (const map of maps) map.destroy()
  maps = []
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  LicenseManager.setLicense('')
  resetModules()
  installModule(story)
  installModule(elevation)
})

describe('without the elevation module', () => {
  it('draws pixel height as flat dots, and geo.view.tilt auto stays 0', async () => {
    const map = make()
    await map.render()
    expect(internals(map)._elevationRuntime).toBeNull()
    expect(map.viewport.tilt).toBe(0)
    expect(faces(map)).toHaveLength(0)
    expect(pixel(map).elevation).toBeNull()
    // The dots themselves are drawn.
    expect(map.element.querySelectorAll('path.apexmaps-pixels').length).toBe(3)
  })

  it('says how to add it, with the import line and the script file', async () => {
    const map = make()
    await map.render()
    expect(map.warnings).toContain(
      `${HEIGHT_NOTE}, so its dots are drawn flat and geo.view.tilt 'auto' stays 0. Add: ${IMPORT_LINE}. With script tags, load apexmaps.elevation.min.js.`,
    )
    // The series notes are rebuilt with every build, and the note with them.
    await map.updateOptions({ series: [PIXEL] } as never)
    expect(map.warnings.filter((w) => w.startsWith(HEIGHT_NOTE))).toHaveLength(1)
  })

  it('counts the dots as a pixel map, and never the elevation it did not draw', async () => {
    const map = make()
    await map.render()
    const used = internals(map)._configPremium()
    expect(used).toContain('pixelMap')
    expect(used).not.toContain('elevation')
  })

  it('still tilts to an explicit geo.view.tilt, which is core, and still gates it', async () => {
    const map = make(
      options([{ ...PIXEL, height: undefined }], { geo: { map: GEO, view: { tilt: 20 } } }),
    )
    await map.render()
    expect(map.viewport.tilt).toBe(20)
    expect(internals(map)._configPremium()).toContain('elevation')
  })

  it('skips a spike series, says so, and gates nothing', async () => {
    const globe = { map: GEO, projection: 'orthographic' }
    const map = make(options([{ ...SPIKE, direction: 'radial' }], { geo: globe }))
    await map.render()
    expect(map.series).toHaveLength(0)
    expect(map.element.querySelector('g.apexmaps-spikes')).toBeNull()
    expect(map.warnings).toContain(
      `series 0 ${SPIKE_NOTE}, so it is skipped. Add: ${IMPORT_LINE}. With script tags, load apexmaps.elevation.min.js.`,
    )
    expect(internals(map)._configPremium()).not.toContain('elevation')
    expect(map.element.querySelector(WATERMARK)).toBeNull()
  })

  it('says nothing for a map with no height and no spikes', async () => {
    const map = make(options([{ ...PIXEL, height: undefined }]))
    await map.render()
    expect(map.warnings.some((w) => w.includes('elevation module'))).toBe(false)
  })

  it('serialises the same spec with and without the module', async () => {
    const without = make()
    await without.render()
    installModule(elevation)
    const withModule = make()
    await withModule.render()
    expect(withModule.toSpec()).toEqual(without.toSpec())
  })
})

describe('registering the elevation module', () => {
  it('before the map is built: columns, the automatic tilt and the gate', async () => {
    installModule(elevation)
    const map = make(options([PIXEL, SPIKE]))
    await map.render()
    expect(map.viewport.tilt).toBe(35)
    expect(faces(map).length).toBeGreaterThan(0)
    expect(spikes(map)).toHaveLength(1)
    expect(internals(map)._configPremium()).toContain('elevation')
    expect(map.warnings.some((w) => w.includes('elevation module is not registered'))).toBe(false)
  })

  it('after the map rendered: picked up by the next updateOptions', async () => {
    const map = make(options([PIXEL, SPIKE]))
    await map.render()
    expect(map.viewport.tilt).toBe(0)

    installModule(elevation)
    // Registering touches no live map.
    expect(internals(map)._elevationRuntime).toBeNull()
    await map.updateOptions({})
    expect(internals(map)._elevationRuntime).not.toBeNull()
    expect(map.viewport.tilt).toBe(35)
    expect(faces(map).length).toBeGreaterThan(0)
    expect(spikes(map)).toHaveLength(1)
    expect(map.warnings.some((w) => w.includes('elevation module is not registered'))).toBe(false)
    expect(document.getElementById('apexmaps-styles-elevation')).not.toBeNull()
  })

  it('while the geometry loads: used by the first draw', async () => {
    let release!: (geo: unknown) => void
    const pending = new Promise((resolve) => (release = resolve))
    ApexMaps.registerMap('modulesElevation/deferred', (() => pending) as never)
    const map = make(options([PIXEL], { geo: { map: 'modulesElevation/deferred' } }))
    const rendering = map.render()
    installModule(elevation)
    release(GEO)
    await rendering
    expect(map.viewport.tilt).toBe(35)
    expect(faces(map).length).toBeGreaterThan(0)
  })

  it('twice, through use() and the script build, attaches once per map', async () => {
    const { module, calls } = counted()
    ApexMaps.use(module)
    installModule(module)
    ApexMaps.use(module, module)
    expect((globalThis as Record<string, any>)[MODULE_SLOT].elevation).toEqual([module])
    const map = make()
    await map.render()
    await map.updateOptions({})
    await map.render()
    expect(calls).toHaveLength(1)
    const other = make()
    await other.render()
    expect(calls).toHaveLength(2)
  })

  it('built for another contract: warns, draws flat and skips spikes, never throws', async () => {
    const { module, calls } = counted(999, '0.9.0')
    ApexMaps.use(module)
    const map = make(options([PIXEL, SPIKE]))
    await expect(map.render()).resolves.toBe(map)
    expect(calls).toHaveLength(0)
    expect(map.viewport.tilt).toBe(0)
    expect(faces(map)).toHaveLength(0)
    expect(map.element.querySelector('g.apexmaps-spikes')).toBeNull()
    expect(map.warnings.some((w) => w.includes('built for module contract 999'))).toBe(true)
    // The mismatch note says it; the "not registered" ones would contradict it.
    expect(map.warnings.some((w) => w.includes('elevation module is not registered'))).toBe(false)
    expect(internals(map)._configPremium()).not.toContain('elevation')
    await expect(map.updateOptions({})).resolves.toBe(map)
    expect(faces(map)).toHaveLength(0)

    // A compatible copy registered after the old one is used by a new map.
    ApexMaps.use(elevation)
    const next = make(options([PIXEL, SPIKE]))
    await next.render()
    expect(internals(next)._attached.get('elevation')).toBe(elevation)
    expect(next.viewport.tilt).toBe(35)
    expect(faces(next).length).toBeGreaterThan(0)
  })
})

describe('tearing the elevation module down', () => {
  it('leaves no frame pending when the map goes mid-grow', async () => {
    const pending = new Map<number, FrameRequestCallback>()
    let seq = 0
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      pending.set(++seq, cb)
      return seq
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      pending.delete(id)
    })
    const motions: ColumnMotion[] = []
    const run = ColumnMotion.run
    vi.spyOn(ColumnMotion, 'run').mockImplementation((args) => {
      const motion = run.call(ColumnMotion, args)
      if (motion) motions.push(motion)
      return motion
    })
    installModule(elevation)
    const map = make(options([PIXEL], { chart: { animations: { entrance: true } } }))
    await map.render()
    expect(motions.length).toBeGreaterThan(0)
    expect(motions.every((m) => m.running)).toBe(true)
    const frames = motions.map((m) => (m as unknown as { frame: number | null }).frame)
    expect(frames.every((f) => f !== null && pending.has(f))).toBe(true)

    map.destroy()
    expect(motions.every((m) => !m.running)).toBe(true)
    for (const frame of frames) expect(pending.has(frame as number)).toBe(false)
  })
})
