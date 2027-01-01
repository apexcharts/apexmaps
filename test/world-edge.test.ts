// @vitest-environment jsdom
/**
 * Tiles and the `viewChange` bounds where the screen shows past the world.
 *
 * Both used to invert the screen's corners, and d3 wraps a longitude past the
 * world's edge round to the far side: a corner just left of the map inverts to a
 * longitude near its right edge. So a webMercator world in an ordinary landscape
 * box drew no tiles at all (the columns came out back to front) while still
 * fading the basemap for them, and reported bounds of -64.6 to 64.6 for a view
 * of the whole world. A view across the antimeridian did the same at any zoom.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import ApexMaps from '../src/ApexMaps'
import type { ApexMapsOptions } from '../src/types'

/** A clockwise lon/lat box, which d3-geo reads as the inside of the box. */
function box(west: number, south: number, east: number, north: number) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { iso_a3: 'BOX', name: 'Box' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [west, south],
              [west, north],
              [east, north],
              [east, south],
              [west, south],
            ],
          ],
        },
      },
    ],
  }
}

const WORLD = box(-180, -85, 180, 85)
const TILES = { url: 'https://tiles.test/{z}/{x}/{y}.png', attribution: 'Test tiles' }

let el: HTMLElement
let map: any

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy?.()
  map = null
  el.remove()
  vi.unstubAllGlobals()
})

async function build(geo: Record<string, unknown>, chart: Record<string, unknown> = {}) {
  map = new ApexMaps(el, {
    chart: { width: 800, height: 500, animations: { enabled: false }, ...chart },
    debug: { enabled: false },
    geo: geo as ApexMapsOptions['geo'],
  })
  await map.render()
  return map
}

/** Past the delay a tile level waits for the camera to rest on it. */
const rest = () => new Promise((r) => setTimeout(r, 200))

const tileCoords = () =>
  [...el.querySelectorAll<SVGImageElement>('image.apexmaps-tile')].map((img) => {
    const [z, x, y] = (img.getAttribute('href') ?? '').match(/(\d+)\/(\d+)\/(\d+)\.png$/)!.slice(1)
    return { z: +z, x: +x, y: +y }
  })

describe('tiles past the edge of the world', () => {
  it('draws the opening world view when the world is narrower than the plot', async () => {
    await build({ map: WORLD, projection: 'webMercator', tiles: TILES })
    await rest()
    const coords = tileCoords()
    expect(coords).toHaveLength(4)
    expect(new Set(coords.map((c) => c.z))).toEqual(new Set([1]))
    expect(el.classList.contains('apexmaps--tiles')).toBe(true)
  })

  it('draws the tiles at the east edge of a view across the antimeridian', async () => {
    await build(
      { map: WORLD, projection: 'webMercator', tiles: TILES },
      { width: 400, height: 300 },
    )
    map.camera.jumpTo({ center: [170, 62], zoom: 6 })
    await rest()
    // The opening level stays under the new one until the new tiles load, which
    // in jsdom is never, so only the level the camera settled on is checked.
    const top = Math.max(...tileCoords().map((c) => c.z))
    const coords = tileCoords().filter((c) => c.z === top)
    expect(top).toBeGreaterThan(0)
    const n = 2 ** top
    expect(coords.some((c) => c.x === n - 1)).toBe(true)
    expect(coords.every((c) => c.x > n / 2)).toBe(true)
  })

  it('draws nothing, and leaves the basemap alone, once panned clean off the world', async () => {
    await build({ map: WORLD, projection: 'webMercator', tiles: TILES })
    // The world is 468px wide and starts 166px in, so this clears it by 300px.
    map.camera.panBy(-1000, 0)
    await rest()
    expect(tileCoords()).toHaveLength(0)
    expect(el.classList.contains('apexmaps--tiles')).toBe(false)
  })
})

describe('getView().bounds past the edge of the world', () => {
  it('reports the whole world for a webMercator world narrower than the plot', async () => {
    await build({ map: WORLD, projection: 'webMercator' })
    const [[west], [east]] = map.getView().bounds
    expect(west).toBeCloseTo(-180, 6)
    expect(east).toBeCloseTo(180, 6)
  })

  it('stops at the antimeridian for a webMercator view across it', async () => {
    await build({ map: WORLD, projection: 'webMercator' })
    map.camera.jumpTo({ center: [170, 62], zoom: 6 })
    const [[west, south], [east, north]] = map.getView().bounds
    expect(west).toBeGreaterThan(115)
    expect(west).toBeLessThan(130)
    expect(east).toBeCloseTo(180, 6)
    expect(south).toBeLessThan(62)
    expect(north).toBeGreaterThan(62)
  })

  it('keeps a view with no edge on screen exact', async () => {
    await build({ map: WORLD, projection: 'webMercator' })
    map.camera.jumpTo({ center: [10, 50], zoom: 6 })
    const bounds = map.getView().bounds
    const nw = map.viewport.screenToLonLat([0, 0])
    const se = map.viewport.screenToLonLat([800, 500])
    expect(bounds[0][0]).toBeCloseTo(nw[0], 6)
    expect(bounds[1][0]).toBeCloseTo(se[0], 6)
    expect(bounds[1][1]).toBeCloseTo(nw[1], 6)
    expect(bounds[0][1]).toBeCloseTo(se[1], 6)
  })

  it('ignores the far side of the world on a flat projection whose edge is on screen', async () => {
    // A tall box near 170 degrees east, fitted into a wide plot, so the screen
    // runs past 180 where equalEarth draws nothing.
    await build({ map: box(160, -50, 178, -5), projection: 'equalEarth' }, { height: 300 })
    const [[west], [east]] = map.getView().bounds
    // Sampled, so close rather than exact, but on the right side of the world:
    // before, one sample past 180 wrapped round and west came out near -180.
    expect(west).toBeGreaterThan(50)
    expect(east).toBeGreaterThan(170)
    expect(east).toBeLessThanOrEqual(180)
  })
})
