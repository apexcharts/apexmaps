// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { geoMercator } from 'd3-geo'
import ApexMaps from '../src/ApexMaps'
import { PREMIUM_FEATURES } from '../src/core/premium'
import type { PremiumFeature } from '../src/core/premium'
import { LicenseManager } from 'apex-commons'
import { installModule } from '../src/modules/contract'
import { resetModules } from '../src/modules/registry'
import { story } from '../src/story'
import { elevation } from '../src/elevation'

/**
 * Every licensed feature is actually gated, and nothing else is.
 *
 * `PREMIUM_FEATURES` is a list of strings, and a name on it does nothing until a
 * call site passes it to `_requirePremium`. `story` sat on that list from the
 * first release with no call site, so the primary paid differentiator was free
 * and the licence tests passed anyway (they were watching a watermark that
 * arrived from a defect elsewhere). A list is not evidence.
 *
 * So each feature below is driven twice: once with the option that turns it on,
 * which must watermark without a licence, and once without it, which must not.
 * The negative half matters as much: it is what fails if the free tier starts
 * watermarking again.
 *
 * No forged key here, unlike license.test.ts. With no licence at all the verdict
 * is invalid synchronously, so the watermark decision is made during render and
 * there is no asynchronous verification to wait out. That keeps this file about
 * gating and that one about verification.
 */

const WATERMARK = '[data-apexcharts-watermark]'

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

/** The free tier: a choropleth and nothing else. */
const BASE = {
  geo: { map: BOX },
  series: [{ type: 'choropleth', data: [{ key: 'AAA', value: 1 }] }],
}

/**
 * Named ahead of the features themselves, so there is nothing to drive yet. Any
 * other name without an entry in ACTIVATES fails the last test in this file,
 * which is how a feature cannot be declared premium and shipped free.
 */
const UNBUILT: readonly PremiumFeature[] = ['morph', 'presentation', 'timePlayback', 'webgl']

/** The smallest option that puts each feature into use. */
const ACTIVATES: Partial<Record<PremiumFeature, Record<string, unknown>>> = {
  annotations: {
    annotations: { points: [{ at: [4, 4], label: { text: 'here' } }] },
  },
  clustering: {
    series: [
      {
        type: 'marker',
        data: [
          { lon: 1, lat: 1 },
          { lon: 1.1, lat: 1.1 },
        ],
        cluster: {},
      },
    ],
  },
  // Registered in beforeEach. Every built-in name stays free, so this asserts the
  // distinction rather than just "a projection was set".
  customProjection: { geo: { map: BOX, projection: 'testOnly' } },
  // Named directly rather than through `geo.layout`, because that is the route
  // the gate cannot see in the config: it has to come off the resolved geometry.
  // `registerLayout` is the caller's own table, which is gated the same way.
  gridLayout: { geo: { map: 'testOnly/quad@hex' } },
  hexbin: {
    series: [
      {
        type: 'hexbin',
        data: [
          { lon: 1, lat: 1 },
          { lon: 1.1, lat: 1.1 },
        ],
      },
    ],
  },
  drilldown: {
    series: [
      {
        type: 'choropleth',
        data: [{ key: 'AAA', value: 1 }],
        // Never resolves, and never has to: configuring a drilldown is using it,
        // because the reader can drill whether or not a click has happened.
        drilldown: { map: () => null },
      },
    ],
  },
  imageFill: {
    series: [
      {
        type: 'choropleth',
        data: [{ key: 'AAA', value: 1 }],
        fill: { image: { src: 'flag.png' } },
      },
    ],
  },
  // A tilt on a plain choropleth: the third dimension is the view, not the series.
  elevation: { geo: { map: BOX, view: { tilt: 20 } } },
  linkGroup: { link: { group: 'group-1' } },
  patternFill: {
    series: [
      {
        type: 'choropleth',
        data: [{ key: 'AAA', value: 1 }],
        fill: { pattern: { type: 'dots' } },
      },
    ],
  },
  // The same row a choropleth would take: the gate is on the mark, not the data.
  pixelMap: {
    series: [{ type: 'pixel', data: [{ key: 'AAA', value: 1 }] }],
  },
  routes: {
    series: [{ type: 'arc', data: [{ from: [0, 0], to: [8, 8] }] }],
  },
  // The alias from before the story engine: still gated on its own.
  story: { chart: { context: 'story' } },
  // Configuring a url is using it, whether or not a tile is in view yet.
  tiles: {
    geo: { map: BOX, projection: 'webMercator', tiles: { url: 'https://t.test/{z}/{x}/{y}.png' } },
  },
}

/**
 * The smallest change that takes each feature back out of use, applied through
 * `updateOptions`. Written by hand rather than derived, because the merge skips
 * `undefined` (so a key cannot be blanked), replaces arrays and deep-merges
 * objects, and each feature turns off differently under those rules.
 */
const TURNS_OFF: Partial<Record<PremiumFeature, Record<string, unknown>>> = {
  annotations: { annotations: { points: [] } },
  clustering: { series: BASE.series },
  customProjection: { geo: { projection: 'mercator' } },
  drilldown: { series: BASE.series },
  elevation: { geo: { view: { tilt: 0 } } },
  gridLayout: { geo: { map: BOX } },
  hexbin: { series: BASE.series },
  imageFill: { series: BASE.series },
  linkGroup: { link: { group: '' } },
  patternFill: { series: BASE.series },
  pixelMap: { series: BASE.series },
  routes: { series: BASE.series },
  story: { chart: { context: 'dashboard' } },
  tiles: { geo: { tiles: { url: '' } } },
}

describe('premium gating', () => {
  let el: HTMLElement

  beforeEach(() => {
    el = document.createElement('div')
    Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true })
    Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
    document.body.appendChild(el)
    LicenseManager.setLicense('')
    ApexMaps.registerProjection('testOnly', geoMercator as never)
    ApexMaps.registerLayout('testOnly/quad@hex', {
      keyField: 'iso_a3',
      cells: { AAA: [0, 0], BBB: [1, 0] },
    })
  })

  afterEach(() => {
    el.remove()
    LicenseManager.setLicense('')
  })

  async function watermarked(options: Record<string, unknown>) {
    const map = new ApexMaps(el, { ...BASE, ...options } as never)
    await map.render()
    const marked = el.querySelector(WATERMARK) !== null
    map.destroy()
    return marked
  }

  it('does not watermark the free tier', async () => {
    expect(await watermarked({})).toBe(false)
  })

  it('does not watermark a built-in projection', async () => {
    expect(await watermarked({ geo: { map: BOX, projection: 'mercator' } })).toBe(false)
  })

  it('does not watermark a cluster that is explicitly off', async () => {
    expect(
      await watermarked({
        series: [{ type: 'marker', data: [{ lon: 1, lat: 1 }], cluster: { enabled: false } }],
      }),
    ).toBe(false)
  })

  for (const [feature, options] of Object.entries(ACTIVATES)) {
    it(`watermarks an unlicensed ${feature}`, async () => {
      expect(await watermarked(options)).toBe(true)
    })
  }

  // The watermark describes the map on screen, not the map's history. Premium
  // usage is recomputed from the config on every options change, so taking the
  // feature back out takes the watermark with it. Both directions are asserted in
  // one test, because the interesting failure is the second half only.
  for (const feature of Object.keys(ACTIVATES) as PremiumFeature[]) {
    it(`clears the watermark when ${feature} is turned off`, async () => {
      const off = TURNS_OFF[feature]
      expect(off, `${feature} has no entry in TURNS_OFF`).toBeDefined()

      const map = new ApexMaps(el, { ...BASE, ...ACTIVATES[feature] } as never)
      await map.render()
      expect(el.querySelector(WATERMARK)).not.toBeNull()

      await map.updateOptions(off as never)
      expect(el.querySelector(WATERMARK)).toBeNull()

      map.destroy()
    })
  }

  describe('a story', () => {
    const SCENES = { story: { scenes: [{ id: 'a' }, { id: 'b' }] } }
    const used = (map: ApexMaps) =>
      (map as unknown as { _premiumUsed: Set<PremiumFeature> })._premiumUsed

    it('watermarks a story with scenes', async () => {
      expect(await watermarked(SCENES)).toBe(true)
    })

    it('does not watermark a story with no scenes', async () => {
      expect(await watermarked({ story: { scenes: [] } })).toBe(false)
    })

    it('clears the watermark when the story is removed', async () => {
      const map = new ApexMaps(el, { ...BASE, ...SCENES } as never)
      await map.render()
      expect(el.querySelector(WATERMARK)).not.toBeNull()
      expect(used(map).has('story')).toBe(true)

      await map.updateOptions({ story: undefined })
      expect(el.querySelector(WATERMARK)).toBeNull()
      expect(used(map).size).toBe(0)
      map.destroy()
    })

    it('counts a licensed series type in any scene from the first scene on', async () => {
      const map = new ApexMaps(el, {
        ...BASE,
        story: {
          scenes: [
            { id: 'a' },
            { id: 'b', series: [{ type: 'arc', data: [{ from: [0, 0], to: [8, 8] }] }] },
          ],
        },
      } as never)
      await map.render()
      expect(map.story!.index).toBe(0)
      expect(used(map).has('routes')).toBe(true)
      map.destroy()
    })

    it('keeps counting the configured series while a scene draws others', async () => {
      const map = new ApexMaps(el, {
        ...BASE,
        series: [...BASE.series, { type: 'arc', data: [{ from: [0, 0], to: [8, 8] }] }],
        story: { scenes: [{ id: 'a', series: BASE.series }, { id: 'b' }] },
      } as never)
      await map.render()
      await new Promise((done) => setTimeout(done, 0))
      expect(map.series.some((s) => s.kind !== 'features')).toBe(false)
      // Recomputed while the scene's series are the ones drawn.
      await map.updateOptions({ legend: { show: true } })
      expect(used(map).has('routes')).toBe(true)
      map.destroy()
    })

    it('counts a grid layout in any scene from the first scene on', () => {
      // Read from the options alone, so no geometry has to load to answer it.
      const map = new ApexMaps(el, {
        ...BASE,
        geo: { map: 'us' },
        story: { scenes: [{ id: 'a' }, { id: 'b', layout: 'hex' }] },
      } as never)
      const gates = (map as unknown as { _configPremium(): PremiumFeature[] })._configPremium()
      expect(gates).toContain('gridLayout')
      expect(gates).toContain('story')
      map.destroy()
    })

    it('does not count a layout the map cannot draw', () => {
      const map = new ApexMaps(el, {
        ...BASE,
        story: { scenes: [{ id: 'a' }, { id: 'b', layout: 'hex' }] },
      } as never)
      const gates = (map as unknown as { _configPremium(): PremiumFeature[] })._configPremium()
      expect(gates).not.toContain('gridLayout')
      map.destroy()
    })
  })

  describe('a Dorling layout, under gridLayout', () => {
    // Computed from the boundaries rather than named as a pack, so nothing in
    // the geometry's provenance says "layout" until it has been drawn. The gate
    // has to answer from the option as well.
    const DORLING = { geo: { map: BOX, layout: 'dorling' } }

    it('watermarks an unlicensed Dorling layout, short form and options form', async () => {
      expect(await watermarked(DORLING)).toBe(true)
      expect(await watermarked({ geo: { map: BOX, layout: { type: 'dorling', gap: 2 } } })).toBe(
        true,
      )
    })

    it('clears the watermark when the Dorling layout is turned off', async () => {
      const map = new ApexMaps(el, { ...BASE, ...DORLING } as never)
      await map.render()
      expect(el.querySelector(WATERMARK)).not.toBeNull()
      await map.updateOptions({ geo: { layout: null } } as never)
      expect(el.querySelector(WATERMARK)).toBeNull()
      map.destroy()
    })

    it('is due the watermark while its geometry is still loading', async () => {
      // The pending geometry's meta is the boundary pack's, which has no
      // layout, so reading it alone let a keyless page's notice go out as if
      // the map were free, just before the watermark landed.
      let release: (data: unknown) => void = () => {}
      ApexMaps.registerMap(
        'testOnly/slow-dorling',
        () => new Promise((resolve) => (release = resolve)) as never,
      )
      const due = (m: ApexMaps) =>
        (m as unknown as { _premiumMarkDue(): boolean })._premiumMarkDue()

      const other = document.createElement('div')
      document.body.appendChild(other)
      const free = new ApexMaps(other, { ...BASE, geo: { map: 'testOnly/slow-dorling' } } as never)
      const freeRendering = free.render()
      expect(due(free)).toBe(false)

      const map = new ApexMaps(el, {
        ...BASE,
        geo: { map: 'testOnly/slow-dorling', layout: 'dorling' },
      } as never)
      const rendering = map.render()
      expect(due(map)).toBe(true)
      expect(el.querySelector(WATERMARK)).toBeNull()

      release(BOX)
      await Promise.all([rendering, freeRendering])
      expect(el.querySelector(WATERMARK)).not.toBeNull()
      expect(other.querySelector(WATERMARK)).toBeNull()
      map.destroy()
      free.destroy()
      other.remove()
    })
  })

  /** The features the config put into use, as recorded after a render. */
  async function used(options: Record<string, unknown>) {
    const map = new ApexMaps(el, { ...BASE, ...options } as never)
    await map.render()
    const features = [...(map as unknown as { _premiumUsed: Set<string> })._premiumUsed].sort()
    map.destroy()
    return features
  }

  describe('elevation', () => {
    const PIXEL = { type: 'pixel', data: [{ key: 'AAA', value: 1 }] }

    it('puts pixel columns under both pixelMap and elevation', async () => {
      expect(await used({ series: [{ ...PIXEL, height: true }] })).toEqual([
        'elevation',
        'pixelMap',
      ])
    })

    it('counts the automatic tilt, which height alone resolves to 35 degrees', async () => {
      const map = new ApexMaps(el, { ...BASE, series: [{ ...PIXEL, height: true }] } as never)
      await map.render()
      expect(map.viewport.tilt).toBe(35)
      map.destroy()
    })

    it('gates an explicit tilt with nothing standing on it', async () => {
      const map = new ApexMaps(el, { ...BASE, geo: { map: BOX, view: { tilt: 20 } } } as never)
      await map.render()
      expect(map.viewport.tilt).toBe(20)
      expect([...(map as unknown as { _premiumUsed: Set<string> })._premiumUsed]).toEqual([
        'elevation',
      ])
      expect(el.querySelector(WATERMARK)).not.toBeNull()
      map.destroy()
    })

    describe('without the elevation module', () => {
      beforeEach(() => resetModules())
      afterEach(() => {
        resetModules()
        installModule(story)
        installModule(elevation)
      })

      it('still gates an explicit tilt, which the core draws', async () => {
        const map = new ApexMaps(el, { ...BASE, geo: { map: BOX, view: { tilt: 20 } } } as never)
        await map.render()
        expect(map.viewport.tilt).toBe(20)
        expect([...(map as unknown as { _premiumUsed: Set<string> })._premiumUsed]).toEqual([
          'elevation',
        ])
        expect(el.querySelector(WATERMARK)).not.toBeNull()
        map.destroy()
      })

      it('does not gate height it draws flat, nor the auto tilt that stays 0', async () => {
        const map = new ApexMaps(el, { ...BASE, series: [{ ...PIXEL, height: true }] } as never)
        await map.render()
        expect(map.viewport.tilt).toBe(0)
        expect([...(map as unknown as { _premiumUsed: Set<string> })._premiumUsed]).toEqual([
          'pixelMap',
        ])
        map.destroy()
      })
    })

    it('leaves a flat pixel map under pixelMap alone', async () => {
      expect(await used({ series: [PIXEL] })).toEqual(['pixelMap'])
    })

    it('drops elevation with the height, and keeps pixelMap', async () => {
      const map = new ApexMaps(el, { ...BASE, series: [{ ...PIXEL, height: true }] } as never)
      await map.render()
      await map.updateOptions({ series: [PIXEL] } as never)
      const features = [...(map as unknown as { _premiumUsed: Set<string> })._premiumUsed]
      expect(features).toEqual(['pixelMap'])
      map.destroy()
    })

    it('drops both when the pixel series goes', async () => {
      const map = new ApexMaps(el, { ...BASE, series: [{ ...PIXEL, height: true }] } as never)
      await map.render()
      expect(el.querySelector(WATERMARK)).not.toBeNull()
      await map.updateOptions({ series: BASE.series } as never)
      expect(el.querySelector(WATERMARK)).toBeNull()
      map.destroy()
    })

    it('gates height on a globe, where it stands off the sphere', async () => {
      expect(
        await used({
          geo: { map: BOX, projection: 'orthographic' },
          series: [{ ...PIXEL, height: true }],
        }),
      ).toEqual(['elevation', 'pixelMap'])
    })

    it('leaves the globe itself free, and refuses a tilt on it without gating', async () => {
      expect(
        await watermarked({ geo: { map: BOX, projection: 'orthographic', view: { tilt: 30 } } }),
      ).toBe(false)
    })

    it('does not gate a tilt the tiles refuse', async () => {
      expect(
        await used({
          geo: {
            map: BOX,
            projection: 'webMercator',
            view: { tilt: 30 },
            tiles: { url: 'https://t.test/{z}/{x}/{y}.png' },
          },
        }),
      ).toEqual(['tiles'])
    })

    it('records elevation when updateSeries switches height on', async () => {
      // updateSeries tilts the map and stands the columns up, so the gates it
      // records have to be read again from the new series too.
      const map = new ApexMaps(el, { ...BASE, series: [PIXEL] } as never)
      await map.render()
      map.updateSeries([{ ...PIXEL, height: true }] as never)
      expect(map.viewport.tilt).toBe(35)
      const features = [...(map as unknown as { _premiumUsed: Set<string> })._premiumUsed]
      expect(features.sort()).toEqual(['elevation', 'pixelMap'])
      map.destroy()
    })

    it('watermarks a free map that updateSeries turns into a pixel map, and clears it again', async () => {
      const map = new ApexMaps(el, { ...BASE } as never)
      await map.render()
      expect(el.querySelector(WATERMARK)).toBeNull()
      map.updateSeries([{ ...PIXEL, height: true }] as never)
      expect(el.querySelector(WATERMARK)).not.toBeNull()
      map.updateSeries(BASE.series as never)
      expect(el.querySelector(WATERMARK)).toBeNull()
      map.destroy()
    })

    describe('spikes', () => {
      const SPIKE = { type: 'spike', data: [{ lon: 5, lat: 5, value: 3 }] }
      const GLOBE = { map: BOX, projection: 'orthographic' }

      it('leaves spikes standing up free, on a flat map and on a globe', async () => {
        expect(await used({ series: [SPIKE] })).toEqual([])
        expect(await used({ geo: GLOBE, series: [SPIKE] })).toEqual([])
        expect(await used({ geo: GLOBE, series: [{ ...SPIKE, direction: 'up' }] })).toEqual([])
      })

      it('gates radial spikes on a globe, where they stand off the sphere', async () => {
        expect(await used({ geo: GLOBE, series: [{ ...SPIKE, direction: 'radial' }] })).toEqual([
          'elevation',
        ])
      })

      it('does not gate radial spikes that fall back to standing up off a globe', async () => {
        expect(await used({ series: [{ ...SPIKE, direction: 'radial' }] })).toEqual([])
      })

      it('does not gate a hidden radial series', async () => {
        expect(
          await used({ geo: GLOBE, series: [{ ...SPIKE, direction: 'radial', visible: false }] }),
        ).toEqual([])
      })

      it('clears the watermark when radial spikes are turned back up', async () => {
        const map = new ApexMaps(el, {
          ...BASE,
          geo: GLOBE,
          series: [{ ...SPIKE, direction: 'radial' }],
        } as never)
        await map.render()
        expect(el.querySelector(WATERMARK)).not.toBeNull()
        await map.updateOptions({ series: [{ ...SPIKE, direction: 'up' }] } as never)
        expect(el.querySelector(WATERMARK)).toBeNull()
        map.destroy()
      })
    })

    it('does not gate height on a hidden series or on a screen grid', async () => {
      expect(await used({ series: [{ ...PIXEL, height: true, visible: false }] })).toEqual([
        'pixelMap',
      ])
      expect(await used({ series: [{ ...PIXEL, height: true, grid: 'screen' }] })).toEqual([
        'pixelMap',
      ])
    })
  })

  it('has a live gate, or a declared reason, for every premium feature', () => {
    const covered = new Set([...Object.keys(ACTIVATES), ...UNBUILT])
    const orphans = PREMIUM_FEATURES.filter((feature) => !covered.has(feature))
    expect(orphans).toEqual([])
  })
})
