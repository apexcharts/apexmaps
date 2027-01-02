// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ApexMaps from '../src/ApexMaps'
import { installModule, MODULE_CONTRACT, MODULE_SLOT } from '../src/modules/contract'
import type { ApexMapsModule, ModuleName } from '../src/modules/contract'
import { findModule, resetModules } from '../src/modules/registry'
import { story } from '../src/story'
import { elevation } from '../src/elevation'

/**
 * The opt-in module registry: `ApexMaps.use()`, the `globalThis` slot the
 * script builds write, how a map finds a module (first copy on its own
 * contract), what it says about one built for another contract, and the
 * module stylesheets it adds next to its own.
 *
 * The setup file registers both modules for every test file; each test here
 * starts from an empty slot and puts the setup's registration back after.
 */

const BOX = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { iso_a3: 'AAA', name: 'Alpha' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [8, 0],
            [8, 8],
            [0, 8],
            [0, 0],
          ],
        ],
      },
    },
  ],
}

const OPTIONS = {
  geo: { map: BOX as never },
  series: [{ type: 'choropleth', data: [{ key: 'AAA', value: 1 }] }],
} as never

interface Internals {
  _attached: Map<ModuleName, ApexMapsModule<ModuleName, any, any>>
  _moduleCss: Map<ModuleName, () => void>
  _syncModules(): boolean
}
const internals = (map: ApexMaps) => map as unknown as Internals

function sized(el: HTMLElement): HTMLElement {
  Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  return el
}

function host(): HTMLElement {
  const el = sized(document.createElement('div'))
  document.body.appendChild(el)
  return el
}

/** A copy of a module under another identity, optionally built for another contract. */
function copyOf<N extends ModuleName>(
  module: ApexMapsModule<N, any, any>,
  contract = MODULE_CONTRACT,
  version = '0.0.1',
): ApexMapsModule<N, any, any> {
  return Object.freeze({ ...module, contract, version })
}

const slot = () => (globalThis as Record<string, any>)[MODULE_SLOT]

let maps: ApexMaps[] = []
function make(el = host(), options = OPTIONS): ApexMaps {
  const map = new ApexMaps(el, options)
  maps.push(map)
  return map
}

beforeEach(() => resetModules())
afterEach(() => {
  for (const map of maps) map.destroy()
  maps = []
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  resetModules()
  installModule(story)
  installModule(elevation)
})

describe('ApexMaps.use', () => {
  it('registers each module once and chains', () => {
    expect(ApexMaps.use(story)).toBe(ApexMaps)
    expect(slot().story).toEqual([story])
    ApexMaps.use(story)
    expect(slot().story).toEqual([story])
    expect(ApexMaps.use(story, elevation)).toBe(ApexMaps)
    expect(slot().story).toEqual([story])
    expect(slot().elevation).toEqual([elevation])
  })

  it('warns about anything that is not a module, and registers nothing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => ApexMaps.use({} as never)).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(() => ApexMaps.use(null as never)).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(2)
    expect(String(warn.mock.calls[0][0])).toContain("'apexmaps/story'")
    expect(slot()).toBeUndefined()
  })

  it('leaves the script builds and use() writing the same slot', () => {
    installModule(story)
    ApexMaps.use(story)
    expect(slot().story).toEqual([story])
  })
})

describe('finding a module', () => {
  it('uses the first of two compatible copies', () => {
    const second = copyOf(story)
    ApexMaps.use(story, second)
    expect(slot().story).toEqual([story, second])
    const map = make()
    expect(internals(map)._attached.get('story')).toBe(story)
  })

  it('reports a copy built for another contract, and draws without it', async () => {
    const old = copyOf(story, 999, '0.9.0')
    ApexMaps.use(old)
    const map = make()
    await map.render()
    expect(internals(map)._attached.has('story')).toBe(false)
    const note = map.warnings.find((w) => w.includes('built for module contract 999'))
    expect(note).toBe(
      `apexmaps/story 0.9.0 was built for module contract 999, and this ApexMaps ${ApexMaps.version} needs contract ${MODULE_CONTRACT}, so it is not used and the map draws without scenes. Load the story module from the same ApexMaps release.`,
    )
    expect(document.getElementById('apexmaps-styles-story')).toBeNull()

    // A compatible copy registered after the old one is the one a new map uses.
    ApexMaps.use(story)
    expect(findModule('story')).toEqual({ module: story })
    const next = make()
    await next.render()
    expect(internals(next)._attached.get('story')).toBe(story)
    expect(next.warnings.some((w) => w.includes('built for module contract'))).toBe(false)
  })

  it('says the elevation module draws no columns and spikes when mismatched', async () => {
    ApexMaps.use(copyOf(elevation, 0, '0.1.0'))
    const map = make()
    await map.render()
    expect(map.warnings.join('\n')).toContain(
      'apexmaps/elevation 0.1.0 was built for module contract 0, and this ApexMaps',
    )
    expect(map.warnings.join('\n')).toContain(
      'so it is not used and the map draws without columns and spikes.',
    )
  })

  it('draws without a compatible module whose attach throws, says why once, and never retries it', async () => {
    const attach = vi.fn(() => {
      throw new Error('boom')
    })
    const broken = Object.freeze({ ...story, version: '0.0.2', attach }) as typeof story
    ApexMaps.use(broken)
    const root = host()
    const map = make(root, {
      ...(OPTIONS as object),
      story: { scenes: [{ id: 'a' }, { id: 'b' }] },
    } as never)
    await expect(map.render()).resolves.toBe(map)
    expect(attach).toHaveBeenCalledTimes(1)
    expect(map.story).toBeNull()
    expect(root.querySelector('path')).not.toBeNull()
    const notes = map.warnings.filter((w) => w.includes('apexmaps/story'))
    expect(notes).toEqual([
      'apexmaps/story 0.0.2 failed to attach to this map (boom), so the map draws without scenes. This is a bug in ApexMaps; please report it with this message.',
    ])
    // The failure explains the absence, so the page is not told to add what it has.
    expect(map.warnings.some((w) => w.includes('is not registered'))).toBe(false)
    expect(document.getElementById('apexmaps-styles-story')).toBeNull()
    // Not tried again on later passes, so it cannot throw on every update.
    await map.updateOptions({})
    expect(attach).toHaveBeenCalledTimes(1)
    expect(map.warnings.filter((w) => w.includes('failed to attach'))).toHaveLength(1)
  })

  it('draws a spike map without an elevation module whose attach throws', async () => {
    const broken = Object.freeze({
      ...elevation,
      version: '0.0.3',
      attach: () => {
        throw new TypeError('no host')
      },
    }) as typeof elevation
    ApexMaps.use(broken)
    const map = make(host(), {
      geo: { map: BOX as never },
      series: [{ type: 'spike', data: [{ lon: 4, lat: 4, value: 2 }] }],
    } as never)
    await expect(map.render()).resolves.toBe(map)
    expect(map.series).toHaveLength(0)
    expect(map.warnings.join('\n')).toContain(
      'apexmaps/elevation 0.0.3 failed to attach to this map (no host), so the map draws without columns and spikes.',
    )
    expect(map.warnings.some((w) => w.includes('is a spike series, but'))).toBe(false)
  })

  it('picks up a module registered after the map, on the next updateOptions', async () => {
    const map = make()
    await map.render()
    expect(internals(map)._attached.size).toBe(0)
    ApexMaps.use(story)
    // use() touches no live map.
    expect(internals(map)._attached.size).toBe(0)
    await map.updateOptions({})
    expect(internals(map)._attached.get('story')).toBe(story)
    expect(document.getElementById('apexmaps-styles-story')).not.toBeNull()
  })

  it('never throws on whatever the slot holds, and use() repairs it', async () => {
    ;(globalThis as Record<string, unknown>)[MODULE_SLOT] = { story: 'x', elevation: [{}, null, 3] }
    expect(findModule('story')).toBeNull()
    expect(findModule('elevation')).toBeNull()
    const map = make()
    await expect(map.render()).resolves.toBe(map)
    expect(internals(map)._attached.size).toBe(0)
    ApexMaps.use(story)
    expect(slot().story).toEqual([story])
    ;(globalThis as Record<string, unknown>)[MODULE_SLOT] = 'garbage'
    ApexMaps.use(elevation)
    expect(slot()).toEqual({ elevation: [elevation] })
  })
})

describe('module stylesheets', () => {
  function follows(core: Element | null, sheet: Element | null): boolean {
    if (!core || !sheet) return false
    return !!(core.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING)
  }

  it('go after the core sheet in the head, one use per map, and leave with the last map', async () => {
    ApexMaps.use(story, elevation)
    const a = make()
    const b = make()
    await a.render()
    await b.render()
    const core = document.getElementById('apexmaps-styles')
    const storySheet = document.getElementById('apexmaps-styles-story')
    const elevationSheet = document.getElementById('apexmaps-styles-elevation')
    expect(storySheet?.parentNode).toBe(document.head)
    expect(elevationSheet?.parentNode).toBe(document.head)
    expect(follows(core, storySheet)).toBe(true)
    expect(follows(core, elevationSheet)).toBe(true)
    expect(document.head.querySelectorAll('#apexmaps-styles-story')).toHaveLength(1)

    // A second render of a mounted map, and a later pass, add no second use.
    await a.render()
    internals(a)._syncModules()
    expect(internals(a)._moduleCss.size).toBe(2)

    a.destroy()
    expect(document.getElementById('apexmaps-styles-story')).not.toBeNull()
    b.destroy()
    expect(document.getElementById('apexmaps-styles-story')).toBeNull()
    expect(document.getElementById('apexmaps-styles-elevation')).toBeNull()
    expect(document.getElementById('apexmaps-styles')).toBeNull()
  })

  it('go into the shadow root a map renders in, not the head', async () => {
    ApexMaps.use(story, elevation)
    const outer = document.createElement('div')
    document.body.appendChild(outer)
    const root = outer.attachShadow({ mode: 'open' })
    const el = sized(document.createElement('div'))
    root.appendChild(el)
    const map = make(el)
    await map.render()
    const core = root.getElementById('apexmaps-styles')
    const storySheet = root.getElementById('apexmaps-styles-story')
    const elevationSheet = root.getElementById('apexmaps-styles-elevation')
    expect(follows(core, storySheet)).toBe(true)
    expect(follows(core, elevationSheet)).toBe(true)
    expect(document.head.querySelector('[id^="apexmaps-styles"]')).toBeNull()
    map.destroy()
    expect(root.getElementById('apexmaps-styles-story')).toBeNull()
    expect(root.getElementById('apexmaps-styles-elevation')).toBeNull()
  })

  it('follow a module picked up after the map mounted', async () => {
    const map = make()
    await map.render()
    expect(document.getElementById('apexmaps-styles-elevation')).toBeNull()
    installModule(elevation)
    await map.updateOptions({})
    const sheet = document.getElementById('apexmaps-styles-elevation')
    expect(follows(document.getElementById('apexmaps-styles'), sheet)).toBe(true)
    map.destroy()
    expect(document.getElementById('apexmaps-styles-elevation')).toBeNull()
  })

  it('are not added for a module on another contract', async () => {
    ApexMaps.use(copyOf(elevation, 999))
    const map = make()
    await map.render()
    expect(document.getElementById('apexmaps-styles-elevation')).toBeNull()
  })
})
