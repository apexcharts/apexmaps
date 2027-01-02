// @vitest-environment jsdom
/**
 * `map.setView()`: an absolute view.
 *
 * The camera calls are relative to wherever the map is (`flyTo({ center })`
 * keeps the current zoom, a bare `zoom` keeps the current pan), so a view
 * designed once lands differently depending on where the reader left the map.
 * `setView` says where to be, and the same view has to land in the same place
 * from any starting point, on a flat map and on a globe.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import ApexMaps from '../src/ApexMaps'
import { Viewport } from '../src/geo/Viewport'

const AROUND_THE_WORLD = {
  type: 'FeatureCollection',
  features: [box('AAA', 0), box('BBB', 90), box('DDD', -90), box('EEE', 40, 30, 4)],
}

function box(key, lon, lat = 0, half = 8) {
  return {
    type: 'Feature',
    properties: { iso_a3: key, name: key },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon - half, lat - half],
          [lon - half, lat + half],
          [lon + half, lat + half],
          [lon + half, lat - half],
          [lon - half, lat - half],
        ],
      ],
    },
  }
}

let el
let map

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
  // A clock that moves, so animated moves land, in steps small enough that a
  // second call can interrupt a first one mid-flight.
  let now = 0
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb((now += 16)), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy?.()
  map = null
  el.remove()
  vi.unstubAllGlobals()
})

async function renderFlat(options = {}) {
  map = new ApexMaps(el, {
    chart: { width: 400, height: 300 },
    geo: { map: AROUND_THE_WORLD, projection: 'equirectangular' },
    debug: { enabled: false },
    ...options,
  })
  await map.render()
  return map
}

async function renderGlobe(options = {}) {
  map = new ApexMaps(el, {
    chart: { width: 400, height: 400 },
    geo: { map: AROUND_THE_WORLD, projection: 'orthographic', view: { fit: 'world' } },
    debug: { enabled: false },
    interaction: { rotate: { inertia: false } },
    ...options,
  })
  await map.render()
  return map
}

const featureOf = (key) => {
  const feature = map.geo.features.find((f) => f.key === key)
  return { type: 'Feature', geometry: feature.geometry, properties: {} }
}

/** The screen box an object occupies now, as `[x0, y0, x1, y1]`. */
function screenBox(object) {
  const bounds = map.viewport.measure(object)
  const [ax, ay] = map.viewport.worldToScreen(bounds[0])
  const [bx, by] = map.viewport.worldToScreen(bounds[1])
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]
}

const middle = ([x0, y0, x1, y1]) => [(x0 + x1) / 2, (y0 + y1) / 2]
const snapshot = () => ({ camera: { ...map.viewport.camera }, rotation: [...map.rotation] })

function expectSameView(a, b, digits = 9) {
  expect(a.camera.k).toBeCloseTo(b.camera.k, digits)
  expect(a.camera.x).toBeCloseTo(b.camera.x, digits)
  expect(a.camera.y).toBeCloseTo(b.camera.y, digits)
  for (let i = 0; i < 3; i++) expect(a.rotation[i]).toBeCloseTo(b.rotation[i], digits)
}

/** Move the map somewhere unrelated, so the next view has a real journey. */
async function wander() {
  map.camera.jumpTo({ center: [60, 20], zoom: 3 })
  map.camera.panBy(37, -21)
}

describe('setView on a flat map', () => {
  it('frames the features named by key, in the middle of the plot', async () => {
    await renderFlat()
    expect(await map.setView({ fit: ['BBB'] })).toBe(true)
    const [cx, cy] = middle(screenBox(featureOf('BBB')))
    expect(cx).toBeCloseTo(200, 6)
    expect(cy).toBeCloseTo(150, 6)
  })

  it('frames several keys together', async () => {
    await renderFlat()
    await map.setView({ fit: ['AAA', 'BBB'] }, { transition: 'jump' })
    const both = {
      type: 'FeatureCollection',
      features: [featureOf('AAA'), featureOf('BBB')],
    }
    const [x0, y0, x1, y1] = screenBox(both)
    expect((x0 + x1) / 2).toBeCloseTo(200, 6)
    expect((y0 + y1) / 2).toBeCloseTo(150, 6)
    // Fitted, with the default room round it on the axis that constrains.
    expect(Math.min(x0, 400 - x1)).toBeCloseTo(24, 6)
  })

  it('frames a box, as geo.view.fit reads one', async () => {
    await renderFlat()
    await map.setView({ fit: [-20, -10, 60, 30], padding: 10 }, { transition: 'jump' })
    const [x0, y0, x1, y1] = screenBox({
      type: 'Polygon',
      coordinates: [
        [
          [-20, -10],
          [-20, 30],
          [60, 30],
          [60, -10],
          [-20, -10],
        ],
      ],
    })
    expect((x0 + x1) / 2).toBeCloseTo(200, 6)
    expect((y0 + y1) / 2).toBeCloseTo(150, 6)
    expect(Math.min(x0, 400 - x1, y0, 300 - y1)).toBeCloseTo(10, 6)
  })

  it("frames the level's geometry for 'data', which is the opening view at the opening padding", async () => {
    await renderFlat()
    await wander()
    await map.setView({ fit: 'data', padding: 16 }, { transition: 'jump' })
    expect(map.viewport.camera.k).toBeCloseTo(1, 3)
    expect(map.viewport.camera.x).toBeCloseTo(0, 1)
    expect(map.viewport.camera.y).toBeCloseTo(0, 1)
  })

  it("keeps a 'world' fit below the minimum zoom centred on the world", async () => {
    // Opened on one small box, the whole world needs a scale far under the
    // minimum zoom. Clamped, it has to stay centred: the clamp used to keep the
    // translate worked out for the smaller scale and push the world off centre.
    await renderFlat({
      geo: {
        map: AROUND_THE_WORLD,
        projection: 'equirectangular',
        view: { fit: [-10, -10, 10, 10] },
      },
    })
    expect(await map.setView({ fit: 'world' }, { transition: 'jump' })).toBe(true)
    expect(map.viewport.camera.k).toBe(map.camera.options.minZoom)
    const [sx, sy] = map.viewport.lonLatToScreen([0, 0])
    expect(sx).toBeCloseTo(200, 6)
    expect(sy).toBeCloseTo(150, 6)
  })

  it('keeps resetView with a padding centred when the padding pushes it below the minimum', async () => {
    await renderFlat({
      geo: {
        map: AROUND_THE_WORLD,
        projection: 'equirectangular',
        view: { fit: [-10, -10, 10, 10] },
      },
    })
    const opening = map.viewport.lonLatToScreen([0, 0])
    await wander()
    expect(
      await map.resetView({
        padding: { left: 190, right: 190, top: 10, bottom: 10 },
        transition: 'jump',
      }),
    ).toBe(true)
    expect(map.viewport.camera.k).toBe(map.camera.options.minZoom)
    const [sx, sy] = map.viewport.lonLatToScreen([0, 0])
    expect(sx).toBeCloseTo(opening[0], 6)
    expect(sy).toBeCloseTo(opening[1], 6)
  })

  it('centres on a place at an absolute zoom, the same from anywhere', async () => {
    await renderFlat()
    await map.setView({ center: [20, 10], zoom: 2 })
    const fromOpening = snapshot()

    await wander()
    await map.setView({ center: [20, 10], zoom: 2 })
    expectSameView(snapshot(), fromOpening)
    const [sx, sy] = map.viewport.lonLatToScreen([20, 10])
    expect(sx).toBeCloseTo(200, 6)
    expect(sy).toBeCloseTo(150, 6)
  })

  it('takes zoom 1 for a centre with no zoom, not the current scale', async () => {
    await renderFlat()
    map.camera.jumpTo({ zoom: 3 })
    await map.setView({ center: [20, 10] }, { transition: 'ease', duration: 64 })
    expect(map.viewport.camera.k).toBe(1)
  })

  it('turns a flat projection that can rotate, from the opening framing', async () => {
    await renderFlat()
    await wander()
    await map.setView({ rotate: [30, 0], zoom: 2 })
    expect(map.rotation).toEqual([30, 0, 0])
    // Scaled about the middle of the plot from the identity camera, so the same
    // turn from anywhere is the same view.
    expect(map.viewport.camera).toEqual({ k: 2, x: -200, y: -150 })
  })

  it('fits against the plane as it will be turned', async () => {
    await renderFlat()
    await map.setView({ fit: ['DDD'], rotate: [120, 0] }, { transition: 'jump' })
    expect(map.rotation).toEqual([120, 0, 0])
    const [cx, cy] = middle(screenBox(featureOf('DDD')))
    expect(cx).toBeCloseTo(200, 6)
    expect(cy).toBeCloseTo(150, 6)
  })

  it('leaves the rotation alone when a flat fit does not give one', async () => {
    await renderFlat()
    map.rotateTo([15, 0])
    await map.setView({ fit: ['AAA'] }, { transition: 'jump' })
    expect(map.rotation).toEqual([15, 0, 0])
  })

  it('resolves false for a move interrupted by the next one, and true for that one', async () => {
    await renderFlat()
    const first = map.setView({ center: [60, 0], zoom: 4 }, { transition: 'ease', duration: 2000 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const second = map.setView({ fit: ['AAA'] }, { transition: 'ease', duration: 64 })
    expect(await first).toBe(false)
    expect(await second).toBe(true)
  })

  it('passes the ease and duration through', async () => {
    await renderFlat()
    const easeTo = vi.spyOn(map.camera, 'easeTo')
    await map.setView({ center: [20, 10] }, { transition: 'ease', duration: 48, ease: 'linear' })
    expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({ duration: 48, ease: 'linear' }))
  })

  it('stops a coasting pan first, so the view it lands on stays landed', async () => {
    await renderFlat({
      interaction: { pan: { enabled: true, inertia: true }, rotate: { enabled: false } },
    })
    const surface = map.plot
    surface.dispatchEvent(
      new window.PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 1,
        button: 0,
        clientX: 100,
        clientY: 100,
      }),
    )
    for (const x of [140, 180]) {
      window.dispatchEvent(
        new window.PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 1,
          clientX: x,
          clientY: 100,
        }),
      )
    }
    window.dispatchEvent(
      new window.PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 1,
        clientX: 180,
        clientY: 100,
      }),
    )

    await map.setView({ center: [20, 10], zoom: 2 }, { transition: 'jump' })
    const landed = { ...map.viewport.camera }
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(map.viewport.camera).toEqual(landed)
  })

  it('keeps a view set from a viewChange handler mid-move, rather than the one it replaced', async () => {
    await renderFlat()
    let fired = false
    let second: Promise<boolean> | null = null
    map.on('viewChange', () => {
      if (fired) return
      fired = true
      second = map.setView({ center: [-60, -20], zoom: 3 }, { transition: 'jump' })
    })
    const first = map.setView({ center: [60, 20], zoom: 2 }, { transition: 'ease', duration: 400 })
    expect(await first).toBe(false)
    expect(await second).toBe(true)
    for (let i = 0; i < 40; i++) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(map.viewport.camera.k).toBe(3)
    const [sx, sy] = map.viewport.lonLatToScreen([-60, -20])
    expect(sx).toBeCloseTo(200, 6)
    expect(sy).toBeCloseTo(150, 6)
  })

  it('resolves false before the map has rendered and after it is destroyed', async () => {
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: AROUND_THE_WORLD, projection: 'equirectangular' },
      debug: { enabled: false },
    })
    expect(await map.setView({ fit: 'data' })).toBe(false)
    await map.render()
    map.destroy()
    expect(await map.setView({ fit: 'data' })).toBe(false)
  })
})

describe('setView explains a view it cannot honour', () => {
  const cases: [string, unknown, RegExp][] = [
    ['an unknown key', { fit: ['ZZZ'] }, /"ZZZ", not on the level on screen/],
    ['fit with center', { fit: 'data', center: [0, 0] }, /fit or center, not both/],
    ['a malformed rotate', { rotate: [1] }, /is not \[lambda, phi\]/],
    ['a zoom that is not positive', { center: [0, 0], zoom: -2 }, /not a positive number/],
    ['a malformed box', { fit: [0, 0, 'x', 1] }, /is not 'data', 'world'/],
    ['a view with nothing to say where', { zoom: 2 }, /needs one of fit, center or rotate/],
  ]
  for (const [what, view, message] of cases) {
    it(`declines ${what}`, async () => {
      await renderFlat({ debug: { enabled: true } })
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {})
      vi.spyOn(console, 'groupEnd').mockImplementation(() => {})
      const before = snapshot()
      expect(await map.setView(view as never)).toBe(false)
      expectSameView(snapshot(), before)
      expect(map.warnings.some((w) => message.test(w))).toBe(true)
      expect(log).toHaveBeenCalled()
    })
  }

  it('logs the diagnostics once per call, and only when the call added something', async () => {
    await renderFlat({ debug: { enabled: true } })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const group = vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {})
    vi.spyOn(console, 'groupEnd').mockImplementation(() => {})
    // The spy is shared with the tests above, which are not restored between.
    group.mockClear()

    // Two notes from one call: the ignored zoom and the missing key.
    await map.setView({ fit: ['AAA', 'ZZZ'], zoom: 3 } as never, { transition: 'jump' })
    expect(group).toHaveBeenCalledTimes(1)

    // Nothing new to say: the same notes again, and a view with none.
    await map.setView({ fit: ['AAA', 'ZZZ'], zoom: 3 } as never, { transition: 'jump' })
    await map.setView({ fit: ['AAA'] }, { transition: 'jump' })
    expect(group).toHaveBeenCalledTimes(1)
  })

  it('frames the keys it found and names the ones it did not', async () => {
    await renderFlat()
    expect(await map.setView({ fit: ['AAA', 'ZZZ'] }, { transition: 'jump' })).toBe(true)
    expect(map.warnings.some((w) => w.includes('"ZZZ"'))).toBe(true)
    const [cx] = middle(screenBox(featureOf('AAA')))
    expect(cx).toBeCloseTo(200, 6)
  })

  it('applies the rest and says what it ignored', async () => {
    await renderFlat()
    await map.setView({ center: [0, 0], zoom: 100000 } as never, { transition: 'jump' })
    expect(map.viewport.camera.k).toBe(map.camera.options.maxZoom)
    expect(map.warnings.some((w) => /clamped to/.test(w))).toBe(true)

    await map.setView({ fit: ['AAA'], zoom: 3 } as never, { transition: 'jump' })
    expect(map.warnings.some((w) => /a fit decides its own zoom/.test(w))).toBe(true)
  })

  it('ignores rotate on a projection that cannot turn, and still moves', async () => {
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: AROUND_THE_WORLD, projection: 'albersUsa' },
      debug: { enabled: false },
    })
    await map.render()
    expect(await map.setView({ rotate: [30, 0], zoom: 2 }, { transition: 'jump' })).toBe(true)
    expect(map.rotation).toEqual([0, 0, 0])
    expect(map.viewport.camera.k).toBe(2)
    expect(map.warnings.some((w) => /cannot be turned/.test(w))).toBe(true)
  })
})

describe('setView on a globe', () => {
  it('lands where frameFeature does for one key', async () => {
    await renderGlobe()
    await map.frameFeature('BBB', { transition: 'jump' })
    const framed = snapshot()

    await map.resetView({ transition: 'jump' })
    await wander()
    await map.setView({ fit: ['BBB'] })
    expectSameView(snapshot(), framed)
  })

  it('faces a fit and takes only the roll from its rotate', async () => {
    await renderGlobe()
    await map.setView({ fit: ['BBB'], rotate: [0, 0, 20] })
    expect(map.rotation[0]).toBeCloseTo(-90, 6)
    expect(map.rotation[1]).toBeCloseTo(0, 6)
    expect(map.rotation[2]).toBeCloseTo(20, 9)
    const [sx, sy] = map.viewport.lonLatToScreen([90, 0])
    expect(sx).toBeCloseTo(200, 6)
    expect(sy).toBeCloseTo(200, 6)
  })

  it('warns that lambda and phi do not apply with a centre', async () => {
    await renderGlobe()
    await map.setView({ center: [79, 22], rotate: [10, 10, 5] }, { transition: 'jump' })
    expect(map.rotation[0]).toBeCloseTo(-79, 9)
    expect(map.rotation[2]).toBeCloseTo(5, 9)
    expect(map.warnings.some((w) => /only the gamma of rotate applies/.test(w))).toBe(true)
  })

  it('turns to an exact rotation at an absolute zoom, the same from anywhere', async () => {
    await renderGlobe()
    await wander()
    expect(await map.setView({ rotate: [-79, -22, 10], zoom: 2 })).toBe(true)
    expect(map.rotation).toEqual([-79, -22, 10])
    expect(map.viewport.camera).toEqual({ k: 2, x: -200, y: -200 })
  })

  it("takes a 'world' fit's rotate in full, since the whole sphere decides no facing", async () => {
    await renderGlobe()
    await map.setView({ fit: 'world', rotate: [-40, -30] }, { transition: 'jump' })
    expect(map.rotation).toEqual([-40, -30, 0])
    expect(map.warnings.some((w) => /only the gamma/.test(w))).toBe(false)
  })
})

describe('frameFeature through the shared view path', () => {
  // The framing `frameFeature` did before it became `setView({ fit: [key] })`,
  // written out here so a change to the shared path that moves it shows up.
  it('frames a flat feature exactly as before', async () => {
    await renderFlat()
    const bounds = map.viewport.frameBounds(featureOf('EEE'))
    const before = map.viewport.cameraForBounds(bounds, {
      padding: 24,
      maxZoom: map.camera.options.maxZoom,
    })
    expect(await map.frameFeature('EEE', { transition: 'jump' })).toBe(true)
    expect(map.viewport.camera).toEqual(before)
  })

  it('frames a feature on a globe exactly as before', async () => {
    await renderGlobe()
    const geo = featureOf('BBB')
    const vp = map.viewport
    const center = Viewport.centroid(geo)
    const rotation = vp.rotationFor(center)
    const bounds = vp.underRotation(rotation, () => vp.measure(geo))
    const next = vp.underRotation(rotation, () =>
      vp.cameraForBounds(bounds, { padding: 24, maxZoom: map.camera.options.maxZoom }),
    )
    map.camera.jumpTo({ center, zoom: next.k })
    const before = snapshot()

    await map.resetView({ transition: 'jump' })
    expect(await map.frameFeature('BBB', { transition: 'jump' })).toBe(true)
    expectSameView(snapshot(), before)
  })

  it('still declines an unknown key quietly', async () => {
    await renderFlat()
    expect(await map.frameFeature('ZZZ')).toBe(false)
    expect(map.warnings.some((w) => w.includes('ZZZ'))).toBe(false)
  })
})

describe('the view reports its rotation', () => {
  it('includes rotate in getView and in viewChange', async () => {
    await renderGlobe()
    expect(map.getView().rotate).toEqual(map.rotation)
    const seen = []
    map.on('viewChange', (view) => seen.push(view.rotate))
    map.rotateTo([-30, -10, 5])
    expect(map.getView().rotate).toEqual([-30, -10, 5])
    expect(seen.at(-1)).toEqual([-30, -10, 5])
  })

  it('reports [0, 0, 0] on a projection that cannot turn', async () => {
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: AROUND_THE_WORLD, projection: 'albersUsa' },
      debug: { enabled: false },
    })
    await map.render()
    expect(map.getView().rotate).toEqual([0, 0, 0])
  })
})
