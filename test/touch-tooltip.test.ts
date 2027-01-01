// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import ApexMaps from '../src/ApexMaps'

/**
 * The tooltip after a tap.
 *
 * A pointer that cannot hover gets `pointerout` and `pointerleave` straight
 * after `pointerup`; that is the Pointer Events model, and phones do it on every
 * tap. The map cleared its hover on every `pointerout`, so on a touch screen the
 * tooltip flashed for a frame and was gone before it could be read, on every
 * map. A tap now leaves it up until the reader does something else: taps
 * another region, taps empty map, or drags the map.
 */

const ROW = {
  type: 'FeatureCollection',
  features: [box('AAA', 'Alpha', -30), box('BBB', 'Bravo', -10), box('CCC', 'Charlie', 10)],
}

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

let el: HTMLElement
let map: any

beforeEach(async () => {
  el = document.createElement('div')
  document.body.appendChild(el)
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
  map = new ApexMaps(el, {
    chart: { width: 400, height: 300, animations: { enabled: false } },
    debug: { enabled: false },
    geo: { map: ROW as never, projection: 'equirectangular' },
    series: [
      {
        name: 'Index',
        data: [
          { key: 'AAA', value: 1 },
          { key: 'BBB', value: 2 },
          { key: 'CCC', value: 3 },
        ],
      },
    ],
  })
  await map.render()
})

afterEach(() => {
  map?.destroy?.()
  map = null
  el.remove()
  vi.unstubAllGlobals()
})

const path = (key: string) =>
  el.querySelector(`path.apexmaps-feature[data-key="${key}"]`) as SVGElement
const svg = () => el.querySelector('svg.apexmaps-svg') as SVGSVGElement
const tooltip = () => el.querySelector('.apexmaps-tooltip') as HTMLElement
const shown = () => tooltip().style.display !== 'none'

function pointer(
  target: Element,
  type: string,
  pointerType: 'touch' | 'mouse',
  at: [number, number] = [50, 50],
  relatedTarget: Element | null = null,
) {
  target.dispatchEvent(
    new window.PointerEvent(type, {
      bubbles: true,
      pointerType,
      pointerId: 1,
      clientX: at[0],
      clientY: at[1],
      relatedTarget,
    }),
  )
}

/** The event sequence a touch screen produces for one tap on an element. */
function tap(target: Element, at: [number, number] = [50, 50]) {
  pointer(target, 'pointerover', 'touch', at)
  pointer(target, 'pointerdown', 'touch', at)
  pointer(target, 'pointerup', 'touch', at)
  pointer(target, 'pointerout', 'touch', at)
  pointer(target, 'pointerleave', 'touch', at)
  target.dispatchEvent(
    new window.MouseEvent('click', { bubbles: true, clientX: at[0], clientY: at[1] }),
  )
}

describe('the tooltip on a touch screen', () => {
  it('stays up after a tap, with the region still marked as hovered', () => {
    tap(path('BBB'))
    expect(shown()).toBe(true)
    expect(tooltip().textContent).toContain('Bravo')
    expect(path('BBB').classList.contains('is-hovered')).toBe(true)
    // The tap still selects, as it did.
    expect(map.selection.has('BBB')).toBe(true)
  })

  it('moves to the next region tapped, leaving no hover behind on the first', () => {
    tap(path('AAA'))
    tap(path('CCC'))
    expect(tooltip().textContent).toContain('Charlie')
    expect(path('AAA').classList.contains('is-hovered')).toBe(false)
    expect(path('CCC').classList.contains('is-hovered')).toBe(true)
  })

  it('goes away when the reader taps empty map', () => {
    tap(path('BBB'))
    pointer(svg(), 'pointerdown', 'touch', [5, 5])
    expect(shown()).toBe(false)
    expect(path('BBB').classList.contains('is-hovered')).toBe(false)
  })

  it('goes away once a touch becomes a drag, and survives a tap that wobbles', () => {
    tap(path('BBB'))
    // A finger that moves a pixel or two is still tapping.
    pointer(path('BBB'), 'pointerdown', 'touch', [50, 50])
    pointer(path('BBB'), 'pointermove', 'touch', [51, 51])
    expect(shown()).toBe(true)
    // Well past the slop that tells a drag from a tap.
    pointer(path('BBB'), 'pointermove', 'touch', [90, 70])
    expect(shown()).toBe(false)
  })

  it('goes away when the view moves after the tap', () => {
    tap(path('BBB'))
    map.camera.set({ k: 2, x: 0, y: 0 })
    expect(shown()).toBe(false)
  })

  it('still hides on a mouse pointerout, as before', () => {
    pointer(path('BBB'), 'pointerover', 'mouse')
    expect(shown()).toBe(true)
    pointer(path('BBB'), 'pointerout', 'mouse')
    expect(shown()).toBe(false)
    expect(path('BBB').classList.contains('is-hovered')).toBe(false)
  })

  it('is not disturbed by a mouse view change, which never owned a touch hover', () => {
    pointer(path('BBB'), 'pointerover', 'mouse')
    map.camera.set({ k: 2, x: 0, y: 0 })
    expect(shown()).toBe(true)
  })
})

/**
 * A touch hover ends when what it describes changes, not only when the view
 * moves. A drill without animation, new data and a new map move no camera, so
 * the tooltip stayed up quoting a mark or a value that was no longer there.
 */
describe('the tooltip after a tap, when the map changes under it', () => {
  it('goes away when new data arrives, rather than quoting the old value', async () => {
    tap(path('BBB'))
    expect(tooltip().textContent).toContain('2')
    await map.updateSeries([
      {
        name: 'Index',
        data: [
          { key: 'AAA', value: 10 },
          { key: 'BBB', value: 99 },
          { key: 'CCC', value: 30 },
        ],
      },
    ])
    expect(shown()).toBe(false)
    expect(map.hovered).toBeNull()
    expect(path('BBB').classList.contains('is-hovered')).toBe(false)
  })

  it('goes away when the map is swapped for another', async () => {
    tap(path('BBB'))
    const other = {
      type: 'FeatureCollection',
      features: [box('XXX', 'Xray', -20), box('YYY', 'Yankee', 0)],
    }
    await map.updateOptions({ geo: { map: other as never } })
    expect(shown()).toBe(false)
    expect(map.hovered).toBeNull()
  })

  it('leaves a mouse hover to the pointer, which still says where it is', async () => {
    pointer(path('BBB'), 'pointerover', 'mouse')
    await map.updateSeries([{ name: 'Index', data: [{ key: 'BBB', value: 5 }] }])
    expect(map.hovered).not.toBeNull()
  })

  it('goes away when a tap drills in without animating, and when the trail drills back up', async () => {
    map.destroy()
    const child = {
      type: 'FeatureCollection',
      features: [box('C1', 'Child one', -30), box('C2', 'Child two', 0)],
    }
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300, animations: { enabled: false } },
      debug: { enabled: false },
      geo: { map: ROW as never, projection: 'equirectangular' },
      series: [
        {
          name: 'Index',
          data: [{ key: 'BBB', value: 2 }],
          // One level only, so the tap in the child level below only hovers.
          drilldown: {
            map: (context: { depth: number }) => (context.depth === 1 ? child : null),
            animate: 'none',
            scope: 'all',
          },
        },
      ],
    } as never)
    await map.render()

    tap(path('BBB'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(map.drillDepth).toBe(1)
    // The parent's region is gone, and the hover named it.
    expect(shown()).toBe(false)
    expect(map.hovered).toBeNull()

    tap(path('C1'))
    expect(shown()).toBe(true)
    await map.drillUp()
    expect(map.drillDepth).toBe(0)
    expect(shown()).toBe(false)
    expect(map.hovered).toBeNull()
  })

  it('names the nearby bubble a tap acted on, not the region under the finger', async () => {
    map.destroy()
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300, animations: { enabled: false } },
      debug: { enabled: false },
      geo: { map: ROW as never, projection: 'equirectangular' },
      series: [
        { name: 'Index', data: [{ key: 'BBB', value: 2 }] },
        { type: 'bubble', name: 'Sites', data: [{ name: 'Beacon', lon: -6, lat: 4, value: 1 }] },
      ],
    } as never)
    await map.render()
    const bubble = map.series[1].items[0]
    const [bx, by] = map.viewport.worldToScreen(bubble.world)
    // A tap the region's element receives, inside the bubble's 20px catchment.
    const at: [number, number] = [bx + 15, by]
    tap(path('BBB'), at)
    expect(shown()).toBe(true)
    expect(tooltip().textContent).toContain('Beacon')
    expect(tooltip().textContent).not.toContain('Bravo')
  })

  it('goes away when the nearby mark tapped was a cluster that zoomed apart', async () => {
    map.destroy()
    // Reduced motion, so the zoom is a jump that lands before the click returns.
    vi.stubGlobal('matchMedia', ((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })) as unknown as typeof window.matchMedia)
    window.matchMedia = globalThis.matchMedia
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300, animations: { enabled: false } },
      debug: { enabled: false },
      geo: { map: ROW as never, projection: 'equirectangular' },
      series: [
        {
          type: 'marker',
          name: 'Sites',
          cluster: { radius: 60, minPoints: 2 },
          data: [
            { name: 'North', lon: 0, lat: 30.2 },
            { name: 'South', lon: 0.2, lat: 30 },
          ],
        },
      ],
    } as never)
    await map.render()
    const clusters = map.series[0].clusters(map.viewport.camera.k)
    expect(clusters).toHaveLength(1)
    const [cx, cy] = map.viewport.worldToScreen(clusters[0].world)
    // Beside the cluster, on empty map, so only the proximity pass finds it.
    const at: [number, number] = [cx + 8, cy]
    pointer(svg(), 'pointerdown', 'touch', at)
    pointer(svg(), 'pointerup', 'touch', at)
    svg().dispatchEvent(
      new window.MouseEvent('click', { bubbles: true, clientX: at[0], clientY: at[1] }),
    )

    expect(map.viewport.camera.k).toBeGreaterThan(1)
    // The cluster it would have named no longer exists.
    expect(shown()).toBe(false)
    expect(map.hovered).toBeNull()
  })
})
