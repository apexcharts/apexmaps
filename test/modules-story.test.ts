// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LicenseManager } from 'apex-commons'
import ApexMaps from '../src/ApexMaps'
import { installModule, MODULE_CONTRACT, MODULE_SLOT } from '../src/modules/contract'
import type { ApexMapsModule, ModuleName } from '../src/modules/contract'
import type { StoryMapHost, StoryModule, StoryRuntime } from '../src/modules/hosts'
import { resetModules } from '../src/modules/registry'
import type { PremiumFeature } from '../src/core/premium'
import type { ApexMapsOptions, InteractionOptions, ResolvedOptions } from '../src/types'
import { story } from '../src/story'
import { elevation } from '../src/elevation'
import { Autoplay } from '../src/story/Autoplay'
import { DeepLink } from '../src/story/DeepLink'
import { ScrollDriver } from '../src/story/ScrollDriver'

/**
 * The story module (`apexmaps/story`) on a map: what a map draws without it,
 * picking it up in either order, registering it twice, a copy built for
 * another contract, and that it leaves nothing behind when the map goes.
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

const SERIES = [
  {
    type: 'choropleth',
    data: [
      { key: 'AAA', value: 1 },
      { key: 'BBB', value: 5 },
      { key: 'CCC', value: 9 },
    ],
  },
]

const SCENES = [
  { id: 'a', title: 'All three' },
  { id: 'b', selection: ['BBB'] },
  { id: 'c', view: { center: [28, 4], zoom: 2 } },
]

function options(storyOptions: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) {
  return {
    geo: { map: GEO },
    series: SERIES,
    story: { scenes: SCENES, transition: 'jump', ...storyOptions },
    ...rest,
  } as unknown as ApexMapsOptions
}

interface Internals {
  _attached: Map<ModuleName, ApexMapsModule<ModuleName, any, any>>
  _storyRuntime: StoryRuntime | null
  _sceneOverlay: unknown
  _baseConfig: ResolvedOptions
  _morph: unknown
  _interactionOptions(): InteractionOptions
  _configPremium(): PremiumFeature[]
}
const internals = (map: ApexMaps) => map as unknown as Internals

const WATERMARK = '[data-apexcharts-watermark]'
const IMPORT_LINE = "import { story } from 'apexmaps/story'; ApexMaps.use(story)"
const NOT_REGISTERED = 'story.scenes is set, but the story module is not registered'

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

/** A copy of the story module under another identity that counts its attaches. */
function counted(contract = MODULE_CONTRACT, version = '0.0.1') {
  const calls: StoryMapHost[] = []
  const module: StoryModule = Object.freeze({
    ...story,
    contract,
    version,
    attach(h: StoryMapHost) {
      calls.push(h)
      return story.attach(h)
    },
  })
  return { module, calls }
}

const controls = (map: ApexMaps) => map.element.querySelector('.apexmaps-story')

beforeEach(() => {
  resetModules()
  LicenseManager.setLicense('')
})
afterEach(() => {
  for (const map of maps) map.destroy()
  maps = []
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.useRealTimers()
  LicenseManager.setLicense('')
  resetModules()
  installModule(story)
  installModule(elevation)
})

describe('without the story module', () => {
  it("draws the page's own options, with no scenes, controls or gate", async () => {
    const map = make()
    await map.render()
    expect(map.story).toBeNull()
    expect(controls(map)).toBeNull()
    expect(internals(map)._storyRuntime).toBeNull()
    expect(internals(map)._sceneOverlay).toBeNull()
    expect(map.config).toBe(internals(map)._baseConfig)
    expect(internals(map)._configPremium()).not.toContain('story')
    // Keyless and nothing licensed drawn: no watermark.
    expect(map.element.querySelector(WATERMARK)).toBeNull()
  })

  it('says how to add it, with the import line and the script file', async () => {
    const map = make()
    await map.render()
    const note = map.warnings.find((w) => w.startsWith(NOT_REGISTERED))
    expect(note).toBe(
      `story.scenes is set, but the story module is not registered, so the map draws its own options without scenes or controls. Add: ${IMPORT_LINE}. With script tags, load apexmaps.story.min.js.`,
    )
    // Kept through an options change, which rebuilds the warnings.
    await map.updateOptions({ series: SERIES } as never)
    expect(map.warnings.filter((w) => w.startsWith(NOT_REGISTERED))).toHaveLength(1)
  })

  it('says nothing for a map with no scenes', async () => {
    const map = make({ geo: { map: GEO }, series: SERIES } as never)
    await map.render()
    expect(map.warnings.some((w) => w.includes('story module'))).toBe(false)
  })

  it('leaves the gestures alone for a scroll story', async () => {
    const map = make(options({ scroll: '.step' }))
    await map.render()
    expect(internals(map)._interactionOptions().zoom?.wheel).not.toBe(false)

    // With the module the same options pin the wheel for the page's scroll.
    installModule(story)
    const withModule = make(options({ scroll: '.step' }))
    await withModule.render()
    expect(internals(withModule)._interactionOptions().zoom?.wheel).toBe(false)
  })

  it("still gates the shipped `chart.context: 'story'` alias", async () => {
    const map = make({ geo: { map: GEO }, series: SERIES, chart: { context: 'story' } } as never)
    await map.render()
    expect(map.element.querySelector(WATERMARK)).not.toBeNull()
  })

  it('gates a story with scenes once the module runs it', async () => {
    installModule(story)
    const map = make()
    await map.render()
    expect(internals(map)._configPremium()).toContain('story')
    expect(map.element.querySelector(WATERMARK)).not.toBeNull()
  })

  it('serialises the same spec with and without the module', async () => {
    const without = make()
    await without.render()
    installModule(story)
    const withModule = make()
    await withModule.render()
    await withModule.story!.goTo('c')
    expect(withModule.toSpec()).toEqual(without.toSpec())
  })
})

describe('registering the story module', () => {
  it('before the map is built: map.story exists before the first render', async () => {
    installModule(story)
    const map = make(options({ initial: 'b' }))
    expect(map.story).not.toBeNull()
    expect(map.story!.index).toBe(1)
    await map.render()
    await map.story!.opening
    expect(controls(map)).not.toBeNull()
    expect(map.warnings.some((w) => w.startsWith(NOT_REGISTERED))).toBe(false)
  })

  it('after the map rendered: picked up by the next updateOptions', async () => {
    const map = make()
    await map.render()
    expect(map.story).toBeNull()

    installModule(story)
    // Registering touches no live map.
    expect(map.story).toBeNull()
    await map.updateOptions({})
    expect(map.story).not.toBeNull()
    expect(controls(map)).not.toBeNull()
    await expect(map.story!.opening).resolves.toBe(true)
    expect(map.story!.index).toBe(0)
    expect(map.warnings.some((w) => w.startsWith(NOT_REGISTERED))).toBe(false)
    // And it runs: the next scene lands.
    await expect(map.story!.goTo('b')).resolves.toBe(true)
    expect([...map.selection]).toEqual(['BBB'])
  })

  it('while the geometry loads: used by the first draw', async () => {
    let release!: (geo: unknown) => void
    const pending = new Promise((resolve) => (release = resolve))
    ApexMaps.registerMap('modulesStory/deferred', (() => pending) as never)
    const map = make(options({}, { geo: { map: 'modulesStory/deferred' } }))
    const rendering = map.render()
    installModule(story)
    release(GEO)
    await rendering
    expect(map.story).not.toBeNull()
    expect(controls(map)).not.toBeNull()
  })

  it('twice, through use() and the script build, attaches once per map', async () => {
    const { module, calls } = counted()
    ApexMaps.use(module)
    installModule(module)
    ApexMaps.use(module, module)
    expect((globalThis as Record<string, any>)[MODULE_SLOT].story).toEqual([module])
    const map = make()
    await map.render()
    await map.updateOptions({})
    await map.render()
    expect(calls).toHaveLength(1)
    const other = make()
    await other.render()
    expect(calls).toHaveLength(2)
  })

  it('built for another contract: warns, draws without scenes, never throws', async () => {
    const { module, calls } = counted(999, '0.9.0')
    ApexMaps.use(module)
    const map = make()
    await expect(map.render()).resolves.toBe(map)
    expect(calls).toHaveLength(0)
    expect(map.story).toBeNull()
    expect(controls(map)).toBeNull()
    expect(map.element.querySelector(WATERMARK)).toBeNull()
    expect(map.warnings.some((w) => w.includes('built for module contract 999'))).toBe(true)
    // The mismatch note says it; the "not registered" one would contradict it.
    expect(map.warnings.some((w) => w.startsWith(NOT_REGISTERED))).toBe(false)
    await expect(map.updateOptions({})).resolves.toBe(map)
    expect(map.story).toBeNull()
  })

  it('after a Dorling map rendered: no reseed and no morph', async () => {
    const opts = options({}, { geo: { map: GEO, layout: 'dorling' } })
    const map = make(opts)
    await map.render()
    const paths = () =>
      [...map.element.querySelectorAll('path.apexmaps-feature')].map((p) => p.getAttribute('d'))
    const before = paths()
    expect(before.length).toBe(3)
    installModule(story)
    await map.updateOptions({})
    expect(internals(map)._morph).toBeNull()
    await map.story!.opening
    expect(internals(map)._morph).toBeNull()
    expect(paths()).toEqual(before)
  })
})

describe('tearing the story module down', () => {
  it('destroys every driver and leaves no timer behind', async () => {
    installModule(story)
    const step = () => {
      const el = document.createElement('section')
      el.className = 'step'
      document.body.appendChild(el)
    }
    step()
    step()
    step()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })

    // The baseline: the same page with a story that starts no driver of its
    // own. The core and the licence code can hold timers of their own.
    const start = vi.getTimerCount()
    const plain = make(options({ controls: false }))
    await plain.render()
    await plain.story!.opening
    plain.destroy()
    const baseline = vi.getTimerCount() - start

    const autoplay = vi.spyOn(Autoplay.prototype, 'destroy')
    const deepLink = vi.spyOn(DeepLink.prototype, 'destroy')
    const scroll = vi.spyOn(ScrollDriver.prototype, 'destroy')
    const before = vi.getTimerCount()
    const playing = make(options({ autoplay: { dwell: 50 }, deepLink: 'scene' }))
    const scrolled = make(options({ scroll: '.step' }))
    await playing.render()
    await scrolled.render()
    await playing.story!.opening
    await vi.advanceTimersByTimeAsync(120)
    playing.destroy()
    scrolled.destroy()
    expect(autoplay).toHaveBeenCalledTimes(1)
    expect(deepLink).toHaveBeenCalledTimes(1)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(playing.story).toBeNull()
    expect(scrolled.story).toBeNull()
    expect(vi.getTimerCount() - before).toBeLessThanOrEqual(2 * baseline)
  })
})
