// @vitest-environment jsdom
/**
 * Where the map frames things: the opening fit, `resetView`, and `frameFeature`.
 *
 * Three ways the frame used to come out wrong, each on ordinary input:
 *
 * - `resetView` refitted the whole collection instead of returning to the
 *   opening view, so a pack's recommended box or a `geo.view.fit` box was lost
 *   and outlying geometry decided the frame.
 * - An azimuthal projection fitted data behind its limb (Japan on an
 *   orthographic centred on 0°, 0°) to a NaN scale, a blank map that no later
 *   rotation could recover.
 * - On a flat projection, geometry cut at the antimeridian (Russia, Fiji, the
 *   Aleutians, a Pacific box) measured as the full width of the map, so framing
 *   it framed the world.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ApexMaps from '../src/ApexMaps'

/** A clockwise lon/lat box, which d3-geo reads as the inside of the box. */
function box(key: string, west: number, south: number, east: number, north: number) {
  return {
    type: 'Feature',
    properties: { iso_a3: key, name: key },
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
  }
}

const collection = (...features: unknown[]) => ({ type: 'FeatureCollection', features })

// Resolved from the project root: under jsdom the module URL is an http: URL.
const WORLD = JSON.parse(
  readFileSync(resolve(process.cwd(), 'geo/world-countries-110m.json'), 'utf8'),
)

let el: HTMLElement
let map: any

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
  // Real timestamps, so a flight started by the Reset control actually lands.
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy?.()
  map = null
  el.remove()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

async function render(geo: Record<string, unknown>, chart: Record<string, unknown> = {}) {
  map = new ApexMaps(el, {
    chart: { width: 600, height: 400, animations: { enabled: false }, ...chart },
    debug: { enabled: false },
    geo: geo as never,
  })
  await map.render()
  return map
}

const paths = (cls: string) =>
  [...el.querySelectorAll<SVGPathElement>(`path.${cls}`)].map((p) => p.getAttribute('d') ?? '')

async function settle(timeout = 3000) {
  const start = performance.now()
  while (map.camera.animating && performance.now() - start < timeout) {
    await new Promise((r) => setTimeout(r, 20))
  }
}

function keyOf(name: string): string {
  return map.geo.features.find((f: any) => f.name === name).key
}

describe('resetView returns to the opening view', () => {
  // Europe in the middle, and an outlier far to the east that the requested
  // box leaves out, as NUTS leaves out Réunion.
  const GEO = collection(
    box('AAA', -10, 40, 0, 50),
    box('BBB', 0, 40, 10, 50),
    box('FAR', 118, -22, 122, -18),
  )
  const FIT = [-15, 35, 15, 55]

  it('comes back to the identity camera and the opening centre', async () => {
    await render({ map: GEO, projection: 'mercator', view: { fit: FIT } })
    const opening = map.getView().center
    await map.frameFeature('AAA', { transition: 'jump' })
    expect(map.viewport.camera.k).toBeGreaterThan(1.5)

    await map.resetView({ transition: 'jump' })
    expect(map.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
    const centre = map.getView().center
    expect(centre[0]).toBeCloseTo(opening[0], 6)
    expect(centre[1]).toBeCloseTo(opening[1], 6)
  })

  it('does the same from the Reset view control', async () => {
    await render({ map: GEO, projection: 'mercator', view: { fit: FIT } })
    map.zoomIn()
    await settle()
    const button = el.querySelector<HTMLButtonElement>('[aria-label="Reset view"]')
    expect(button).not.toBeNull()
    button!.click()
    await new Promise((r) => setTimeout(r, 10))
    await settle()
    const { k, x, y } = map.viewport.camera
    expect(k).toBeCloseTo(1, 6)
    expect(x).toBeCloseTo(0, 6)
    expect(y).toBeCloseTo(0, 6)
  })

  it('measures the opening target, not the whole collection, for an explicit padding', async () => {
    await render({ map: GEO, projection: 'mercator', view: { fit: FIT } })
    await map.frameFeature('BBB', { transition: 'jump' })
    // The fit's own padding is 16, so asking for it again is the opening view.
    await map.resetView({ padding: 16, transition: 'jump' })
    expect(map.viewport.camera.k).toBeCloseTo(1, 2)
  })
})

describe('azimuthal projections face the data they fit', () => {
  const JAPAN = collection(box('JPN', 130, 31, 145, 45))

  it('turns an orthographic to data behind the default limb, instead of a NaN map', async () => {
    await render({ map: JAPAN, projection: 'orthographic' })
    const [d] = paths('apexmaps-feature')
    expect(d).toBeTruthy()
    expect(d).not.toContain('NaN')
    for (const s of paths('apexmaps-sphere')) expect(s).not.toContain('NaN')
    expect(map.getView().bounds).not.toBeNull()
    const [lambda, phi] = map.rotation
    expect(lambda).toBeCloseTo(-137.5, 0)
    expect(phi).toBeCloseTo(-38, 0)
  })

  it('does the same on a gnomonic, whose limb is closer still', async () => {
    await render({ map: collection(box('USA', -120, 30, -75, 48)), projection: 'gnomonic' })
    const [d] = paths('apexmaps-feature')
    expect(d).toBeTruthy()
    expect(d).not.toContain('NaN')
    expect(map.getView().center.every(Number.isFinite)).toBe(true)
  })

  it('returns to that facing rotation on reset', async () => {
    await render({ map: JAPAN, projection: 'orthographic' })
    const opening = map.rotation
    map.rotateTo([0, 0, 0])
    await map.resetView({ transition: 'jump' })
    expect(map.rotation[0]).toBeCloseTo(opening[0], 6)
    expect(map.rotation[1]).toBeCloseTo(opening[1], 6)
  })

  it('still returns to it after a resize, which keeps the spin but does not choose again', async () => {
    await render({ map: JAPAN, projection: 'orthographic' }, { width: '100%' })
    const opening = map.rotation
    map.rotateTo([10, 0, 0])
    el.getBoundingClientRect = () => ({ width: 500, height: 400, top: 0, left: 0 }) as DOMRect
    map._relayout()
    expect(map.rotation[0]).toBeCloseTo(10, 6)
    await map.resetView({ transition: 'jump' })
    expect(map.rotation[0]).toBeCloseTo(opening[0], 6)
    expect(map.rotation[1]).toBeCloseTo(opening[1], 6)
  })

  it('frames the opening view again on reset after a resize of a spun globe', async () => {
    // The rotation test above passes even when the frame is lost: a resize
    // fitted the projection under the reader's spin, so the identity camera
    // reset returns to belonged to some other view of the sphere, and Japan
    // landed wholly off the plot.
    el.getBoundingClientRect = () => ({ width: 600, height: 400, top: 0, left: 0 }) as DOMRect
    await render({ map: JAPAN, projection: 'orthographic' }, { width: '100%' })
    const middle: [number, number] = [137.5, 38]
    const opening = map.viewport.lonLatToScreen(middle)
    map.rotateTo([-100, -20, 0])
    el.getBoundingClientRect = () => ({ width: 601, height: 400, top: 0, left: 0 }) as DOMRect
    map._relayout()
    expect(map.viewport.width).toBe(601)
    await map.resetView({ transition: 'jump' })
    const [x, y] = map.viewport.lonLatToScreen(middle)
    // Half a pixel of the extra column, and nothing more.
    expect(Math.abs(x - opening[0])).toBeLessThan(1)
    expect(Math.abs(y - opening[1])).toBeLessThan(1)
  })

  it('keeps the reader where they were across a resize of a spun globe', async () => {
    el.getBoundingClientRect = () => ({ width: 600, height: 400, top: 0, left: 0 }) as DOMRect
    await render({ map: JAPAN, projection: 'orthographic' }, { width: '100%' })
    map.rotateTo([-100, -20, 0])
    map.camera.jumpTo({ zoom: 2 })
    const centre = map.getView().center
    el.getBoundingClientRect = () => ({ width: 640, height: 400, top: 0, left: 0 }) as DOMRect
    map._relayout()
    expect(map.rotation[0]).toBeCloseTo(-100, 6)
    expect(map.viewport.camera.k).toBeCloseTo(2, 6)
    const after = map.getView().center
    expect(after[0]).toBeCloseTo(centre[0], 3)
    expect(after[1]).toBeCloseTo(centre[1], 3)
  })

  it('keeps a rotation the caller asked for, and shows an empty globe rather than NaN', async () => {
    await render({
      map: collection(box('ZER', -10, -10, 10, 10)),
      projection: { name: 'orthographic', rotate: [180, 0] },
    })
    expect(map.rotation[0]).toBeCloseTo(180, 6)
    for (const s of paths('apexmaps-sphere')) expect(s).not.toContain('NaN')
    // The scale is usable, so turning to the data draws it.
    map.rotateTo([0, 0, 0])
    const [d] = paths('apexmaps-feature')
    expect(d).toBeTruthy()
    expect(d).not.toContain('NaN')
  })
})

describe('flat projections frame geometry cut at the antimeridian', () => {
  it('frames Russia on its mainland, not the whole world', async () => {
    await render({ map: WORLD, projection: 'equalEarth' }, { width: 960, height: 500 })
    await map.frameFeature(keyOf('Russia'), { transition: 'jump' })
    const { center } = map.getView()
    expect(center[0]).toBeGreaterThan(60)
    expect(center[0]).toBeLessThan(140)
    expect(map.zoom).toBeGreaterThan(1.8)
  })

  it('frames Fiji on its islands', async () => {
    await render({ map: WORLD, projection: 'equalEarth' }, { width: 960, height: 500 })
    await map.frameFeature(keyOf('Fiji'), { transition: 'jump' })
    expect(Math.abs(map.getView().center[0])).toBeGreaterThan(170)
    expect(map.zoom).toBeGreaterThan(10)
  })

  it('leaves a feature that does not cross alone', async () => {
    await render({ map: WORLD, projection: 'equalEarth' }, { width: 960, height: 500 })
    await map.frameFeature(keyOf('New Zealand'), { transition: 'jump' })
    const { center } = map.getView()
    expect(center[0]).toBeGreaterThan(165)
    expect(center[0]).toBeLessThan(180)
    expect(map.zoom).toBeGreaterThan(5)
  })

  it('turns a flat map to face a geo.view.fit box across the antimeridian', async () => {
    await render(
      { map: WORLD, projection: 'equalEarth', view: { fit: [170, -20, -170, -10] } },
      { width: 960, height: 500 },
    )
    expect(Math.abs(map.getView().center[0])).toBeGreaterThan(175)
    // The box is 40 degrees wide, so it fills the plot rather than sitting in a world view.
    const bounds = map.getView().bounds
    expect(bounds).not.toBeNull()
    expect(map.rotation[0]).toBeCloseTo(180, 6)
  })

  // Data that reaches the seam and the central meridian both has no side to
  // choose: splitting it at the central meridian cut it into hemispheres and
  // opened on Asia, with the Americas or western Europe off screen.
  const worldWhere = (keep: (properties: any) => boolean) => ({
    ...WORLD,
    objects: {
      countries: {
        ...WORLD.objects.countries,
        geometries: WORLD.objects.countries.geometries.filter((g: any) => keep(g.properties)),
      },
    },
  })
  const onScreen = (name: string) => {
    const [[x0, y0], [x1, y1]] = map.viewport.measure(
      map.geo.features.find((f: any) => f.name === name).geometry,
    )
    return x0 >= -1 && y0 >= -1 && x1 <= 961 && y1 <= 501
  }

  it('opens the world without Antarctica on the whole world, not one hemisphere', async () => {
    for (const projection of ['equalEarth', 'mercator', 'naturalEarth']) {
      await render(
        { map: worldWhere((p) => p.name !== 'Antarctica'), projection },
        { width: 960, height: 500 },
      )
      expect(Math.abs(map.getView().center[0]), projection).toBeLessThan(15)
      for (const name of ['Brazil', 'Japan', 'Australia', 'Iceland']) {
        expect(onScreen(name), `${name} on ${projection}`).toBe(true)
      }
      map.destroy()
      map = null
    }
  })

  it('opens Europe with all of Russia on Europe, not on Asia', async () => {
    await render(
      { map: worldWhere((p) => p.continent === 'Europe'), projection: 'equalEarth' },
      { width: 960, height: 500 },
    )
    expect(map.getView().center[0]).toBeLessThan(40)
    for (const name of ['United Kingdom', 'Iceland', 'Portugal']) {
      expect(onScreen(name), name).toBe(true)
    }
  })

  it('fits data across the seam on its larger side where tiles forbid a turn', async () => {
    // The United States in miniature: a mainland, and an island chain that
    // runs across 180 degrees.
    const GEO = collection(
      box('MAIN', -125, 25, -70, 49),
      box('TAIL', 172, 51, 180, 53),
      box('TAIL2', -180, 51, -176, 53),
    )
    await render({
      map: GEO,
      projection: 'webMercator',
      tiles: { url: 'https://tiles.test/{z}/{x}/{y}.png' },
    })
    const main = map.viewport.measure(map.geo.features.find((f: any) => f.key === 'MAIN').geometry)
    const width = main[1][0] - main[0][0]
    // Framed from 180 degrees west to the mainland's east coast, about half the
    // plot's 568px. Before, the map spanned the whole world and the mainland
    // was barely 90px of it.
    expect(width).toBeGreaterThan(250)
    expect(map.rotation).toEqual([0, 0, 0])
  })
})
