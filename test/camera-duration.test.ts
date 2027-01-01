/**
 * Camera moves with no time to run in.
 *
 * `duration: 0` is the ordinary way to ask for no animation, and `easeTo` has
 * always honoured it. `flyTo`, and everything that flies (`fitBounds`,
 * `frameFeature`, `resetView`), divided zero by zero on the first frame instead
 * and wrote NaN into the camera, where every later zoom step kept it. A negative
 * duration or `curve: 0` left a frame loop and a promise that never ended.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Camera, interpolateZoom } from '../src/geo/Camera'
import { Viewport } from '../src/geo/Viewport'

beforeEach(() => {
  // Real timestamps, unlike the usual stub that always passes 0: a stub that
  // never advances the clock would make every animated move hang here too, and
  // the point is to tell a move that lands from one that cannot.
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function setup(): Camera {
  const viewport = new Viewport({ width: 400, height: 300 })
  viewport.setProjection('equirectangular')
  viewport.fit({ type: 'Sphere' }, 0)
  return new Camera({ viewport, onChange: () => {} })
}

/** Resolves, or rejects after `ms`, so a move that never lands fails the test. */
function within<T>(promise: Promise<T>, ms = 200): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('never settled')), ms)),
  ])
}

function expectFinite(camera: Camera): void {
  const { k, x, y } = camera.state
  expect([k, x, y].every(Number.isFinite)).toBe(true)
}

describe('camera moves with no duration', () => {
  it('lands a zero-duration flight at once, finite and where a jump would', async () => {
    const camera = setup()
    await within(camera.flyTo({ zoom: 3, duration: 0 }))
    expectFinite(camera)
    expect(camera.state.k).toBeCloseTo(3, 9)
    expect(camera.animating).toBe(false)
  })

  it('lands a negative or NaN duration instead of looping forever', async () => {
    for (const duration of [-100, Number.NaN]) {
      const camera = setup()
      await within(camera.flyTo({ zoom: 3, duration }))
      expectFinite(camera)
      expect(camera.state.k).toBeCloseTo(3, 9)
      expect(camera.animating).toBe(false)
    }
  })

  it('treats a NaN duration on easeTo as a jump, as it already did for zero', async () => {
    const camera = setup()
    await within(camera.easeTo({ zoom: 2, duration: Number.NaN }))
    expectFinite(camera)
    expect(camera.state.k).toBeCloseTo(2, 9)
  })

  it('frames a box with duration 0 through fitBounds', async () => {
    const camera = setup()
    const bounds: [[number, number], [number, number]] = [
      [100, 100],
      [150, 140],
    ]
    const expected = camera.viewport.cameraForBounds(bounds, { padding: 24 })
    await within(camera.fitBounds(bounds, { duration: 0 }))
    expect(camera.state.k).toBeCloseTo(expected.k, 9)
    expect(camera.state.x).toBeCloseTo(expected.x, 9)
    expect(camera.state.y).toBeCloseTo(expected.y, 9)
  })

  it('keeps zooming after a zero-duration move, rather than staying NaN', async () => {
    const camera = setup()
    await within(camera.flyTo({ zoom: 2, duration: 0 }))
    camera.zoomAbout(1.5, [200, 150])
    expect(camera.state.k).toBeCloseTo(3, 9)
  })

  it('flies with the arc disabled (curve 0) and lands finite', async () => {
    const camera = setup()
    await within(camera.flyTo({ center: [10, 10], zoom: 3, curve: 0, duration: 30 }), 500)
    expectFinite(camera)
    expect(camera.state.k).toBeCloseTo(3, 9)
    const centre = camera.viewport.center()
    expect(centre?.[0]).toBeCloseTo(10, 6)
    expect(centre?.[1]).toBeCloseTo(10, 6)
  })
})

describe('interpolateZoom with the arc disabled', () => {
  it('stays finite, lands on the target and has a finite natural duration', () => {
    const i = interpolateZoom([0, 0, 100], [500, 300, 25], 0)
    for (const t of [0, 0.5, 1]) expect(i(t).every(Number.isFinite)).toBe(true)
    const [x, y, w] = i(1)
    expect(x).toBeCloseTo(500, 6)
    expect(y).toBeCloseTo(300, 6)
    expect(w).toBeCloseTo(25, 6)
    expect(Number.isFinite(i.duration)).toBe(true)
    expect(i.duration).toBeGreaterThan(0)
  })

  it('times a long straight pan like the default flight, not by its length', () => {
    // Zoomed in, a pan of hundreds of view widths is one call away. Counted in
    // widths, the straight path took about 6 minutes for 500 of them; the
    // curved flight over the same move takes under 10 seconds.
    for (const widths of [1, 10, 50, 500]) {
      const straight = interpolateZoom([0, 0, 100], [widths * 100, 0, 100], 0)
      const curved = interpolateZoom([0, 0, 100], [widths * 100, 0, 100])
      expect(straight.duration).toBeGreaterThan(0)
      expect(straight.duration).toBeCloseTo(curved.duration, 6)
      expect(straight.duration).toBeLessThan(12_000)
    }
  })

  it('gives a pure zoom a finite duration too', () => {
    const i = interpolateZoom([10, 10, 200], [10, 10, 50], 0)
    expect(i(0.5).every(Number.isFinite)).toBe(true)
    expect(i(1)[2]).toBeCloseTo(50, 6)
    expect(Number.isFinite(i.duration)).toBe(true)
  })
})
