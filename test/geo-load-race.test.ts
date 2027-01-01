// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import ApexMaps from '../src/ApexMaps'

/**
 * Overlapping geometry loads.
 *
 * `render()` and a map change through `updateOptions()` both cross the event
 * loop to load geometry, and two of them can be in flight at once: a map picker
 * clicked twice, or a framework wrapper pushing new options while the first
 * render is still fetching. Whichever response arrived last used to be drawn,
 * so the map could show one geography while `config.geo.map` named another.
 * These pin "the latest request wins", whatever order the responses land in.
 */

function boxes(prefix: string, count: number) {
  return {
    type: 'FeatureCollection',
    features: Array.from({ length: count }, (_, i) => ({
      type: 'Feature',
      properties: { iso_a3: `${prefix}${i}`, name: `${prefix} ${i}` },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [i * 10, 0],
            [i * 10 + 8, 0],
            [i * 10 + 8, 8],
            [i * 10, 8],
            [i * 10, 0],
          ],
        ],
      },
    })),
  }
}

/** A map whose loader resolves only when the test says so. */
function deferredMap(id: string, count: number): () => void {
  let release: () => void = () => {}
  ApexMaps.registerMap(
    id,
    () => new Promise((resolve) => (release = () => resolve(boxes(id, count) as never))),
  )
  return () => release()
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

let el: HTMLElement

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
})

afterEach(() => {
  el.remove()
})

const featureCount = () => el.querySelectorAll('.apexmaps-feature').length

describe('overlapping geometry loads', () => {
  it('two quick map changes draw the second, even when the first answers last', async () => {
    ApexMaps.registerMap('race/start', boxes('S', 1) as never)
    const releaseSlow = deferredMap('race/slow', 5)
    const releaseFast = deferredMap('race/fast', 2)

    const map = new ApexMaps(el, { chart: { width: 400, height: 300 }, geo: { map: 'race/start' } })
    await map.render()

    const first = map.updateOptions({ geo: { map: 'race/slow' } })
    const second = map.updateOptions({ geo: { map: 'race/fast' } })
    releaseFast()
    await second
    releaseSlow()
    await first
    await tick()

    expect(map.config.geo.map).toBe('race/fast')
    expect(map.mapId).toBe('race/fast')
    expect(featureCount()).toBe(2)
    map.destroy()
  })

  it('a map change sent while render() is still loading is what ends up drawn', async () => {
    const releaseFirst = deferredMap('race/initial', 4)
    ApexMaps.registerMap('race/next', boxes('N', 3) as never)

    const map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: 'race/initial' },
    })
    let rendered = 0
    map.on('rendered', () => rendered++)

    const rendering = map.render()
    const updating = map.updateOptions({ geo: { map: 'race/next' } })
    releaseFirst()
    await Promise.all([rendering, updating])
    await tick()

    expect(map.config.geo.map).toBe('race/next')
    expect(map.mapId).toBe('race/next')
    expect(featureCount()).toBe(3)
    expect(el.querySelectorAll('svg.apexmaps-svg')).toHaveLength(1)
    expect(rendered).toBe(1)
    expect(map.rendered).toBe(true)
    map.destroy()
  })

  it('a failed load that has already been superseded does not fail the newer one', async () => {
    let reject: (error: Error) => void = () => {}
    ApexMaps.registerMap('race/broken', () => new Promise((_, no) => (reject = no)))
    ApexMaps.registerMap('race/good', boxes('G', 2) as never)

    const map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: 'race/broken' },
    })
    const rendering = map.render()
    const updating = map.updateOptions({ geo: { map: 'race/good' } })
    reject(new Error('HTTP 404'))
    await expect(rendering).resolves.toBe(map)
    await expect(updating).resolves.toBe(map)

    expect(map.mapId).toBe('race/good')
    expect(featureCount()).toBe(2)
    map.destroy()
  })

  it('two overlapping render() calls both settle and draw once', async () => {
    // Registered inline, so each load settles in a microtask. Two renders that
    // each kept cancelling the other's token looped here forever without ever
    // yielding to a timer, so the timeout below is a real guard, not a formality.
    ApexMaps.registerMap('race/twice', boxes('T', 3) as never)
    const map = new ApexMaps(el, { chart: { width: 400, height: 300 }, geo: { map: 'race/twice' } })
    let rendered = 0
    map.on('rendered', () => rendered++)

    const both = Promise.all([map.render(), map.render()]).then(() => 'settled')
    const timeout = new Promise((resolve) => setTimeout(() => resolve('hung'), 1000))
    expect(await Promise.race([both, timeout])).toBe('settled')

    expect(map.mapId).toBe('race/twice')
    expect(featureCount()).toBe(3)
    expect(el.querySelectorAll('svg.apexmaps-svg')).toHaveLength(1)
    expect(rendered).toBe(1)
    map.destroy()
  })

  it('a drilldown whose child arrives after a map change does not swap it in', async () => {
    ApexMaps.registerMap('race/parent', boxes('P', 2) as never)
    const releaseChild = deferredMap('race/child', 6)
    ApexMaps.registerMap('race/elsewhere', boxes('E', 3) as never)

    const map = new ApexMaps(el, {
      chart: { width: 400, height: 300, animations: { enabled: false } },
      geo: { map: 'race/parent' },
      series: [
        {
          type: 'choropleth',
          data: [{ key: 'P0', value: 1 }],
          drilldown: { map: 'race/child', animate: 'none', scope: 'all' },
        },
      ],
    } as never)
    await map.render()

    const drilling = map.drillTo('P0')
    await map.updateOptions({ geo: { map: 'race/elsewhere' } })
    releaseChild()
    expect(await drilling).toBe(false)

    expect(map.mapId).toBe('race/elsewhere')
    expect(map.config.geo.map).toBe('race/elsewhere')
    expect(map.drillDepth).toBe(0)
    expect(featureCount()).toBe(3)
    map.destroy()
  })

  /** A choropleth on `start` that drills into `child`, with nothing animated. */
  function drillable(start: string, child: string) {
    return new ApexMaps(el, {
      chart: { width: 400, height: 300, animations: { enabled: false } },
      geo: { map: start },
      series: [
        {
          type: 'choropleth',
          data: [{ key: 'F0', value: 1 }],
          drilldown: { map: child, animate: 'none', scope: 'all' },
        },
      ],
    } as never)
  }

  it('declines a drilldown while the current map change is still loading', async () => {
    ApexMaps.registerMap('race/d-start', boxes('F', 2) as never)
    const releaseNext = deferredMap('race/d-next', 2)
    ApexMaps.registerMap('race/d-child', boxes('C', 4) as never)
    const map = drillable('race/d-start', 'race/d-child')
    await map.render()

    const changing = map.updateOptions({ geo: { map: 'race/d-next' } })
    // The level on screen is about to be replaced: drilling it now would leave
    // the trail describing a level the incoming map draws over.
    expect(await map.drillTo('F0')).toBe(false)
    releaseNext()
    await changing
    expect(map.mapId).toBe('race/d-next')
    map.destroy()
  })

  it('drills on the new map while a superseded map change is still loading', async () => {
    ApexMaps.registerMap('race/s-start', boxes('S', 1) as never)
    const releaseSlow = deferredMap('race/s-slow', 5)
    ApexMaps.registerMap('race/s-fast', boxes('F', 2) as never)
    ApexMaps.registerMap('race/s-child', boxes('C', 4) as never)
    const map = drillable('race/s-start', 'race/s-child')
    await map.render()

    const slow = map.updateOptions({ geo: { map: 'race/s-slow' } })
    await map.updateOptions({ geo: { map: 'race/s-fast' } })
    expect(map.mapId).toBe('race/s-fast')
    // The slow load can never be drawn, so it must not hold drilldown hostage:
    // were it a fetch that never answers, drilldown would be dead for good.
    expect(await map.drillTo('F0')).toBe(true)
    expect(map.drillDepth).toBe(1)

    releaseSlow()
    await slow
    expect(map.mapId).toBe('race/s-child')
    map.destroy()
  })

  it('resolves an update that changes no map, even when the render it waited on fails', async () => {
    let reject: (error: Error) => void = () => {}
    ApexMaps.registerMap('race/fails', () => new Promise((_, no) => (reject = no)))
    const map = new ApexMaps(el, { chart: { width: 400, height: 300 }, geo: { map: 'race/fails' } })
    const rendering = map.render()
    const recolouring = map.updateOptions({ colors: ['#123456'] } as never)
    reject(new Error('HTTP 500'))
    // The render's caller hears about its failure once; the colour change
    // asked for no geometry and has nothing to fail with.
    await expect(rendering).rejects.toThrow('HTTP 500')
    await expect(recolouring).resolves.toBe(map)
    map.destroy()
  })

  it('still waits on the render, and its outcome, for an update that changes the map', async () => {
    const releaseFirst = deferredMap('race/w-first', 2)
    let reject: (error: Error) => void = () => {}
    ApexMaps.registerMap('race/w-broken', () => new Promise((_, no) => (reject = no)))
    const map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: 'race/w-first' },
    })
    const rendering = map.render()
    const changing = map.updateOptions({ geo: { map: 'race/w-broken' } })
    rendering.catch(() => {})
    releaseFirst()
    await tick()
    reject(new Error('HTTP 404'))
    await expect(changing).rejects.toThrow('HTTP 404')
    map.destroy()
  })
})
