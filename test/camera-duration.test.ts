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

/**
 * Whether a move arrived.
 *
 * A stopped move used to resolve exactly as a finished one did, so a caller
 * awaiting it could not tell that the camera had been taken somewhere else on
 * the way, and carried on as if it had landed.
 */
describe('camera moves report whether they landed', () => {
  /** Resolves on the next frame or so, once a move is genuinely under way. */
  const aFrame = () => new Promise((resolve) => setTimeout(resolve, 20))

  it('resolves true when each kind of move lands', async () => {
    const camera = setup()
    expect(await within(camera.flyTo({ zoom: 2, duration: 30 }))).toBe(true)
    expect(await within(camera.easeTo({ zoom: 3, duration: 30 }))).toBe(true)
    expect(
      await within(
        camera.fitBounds(
          [
            [100, 100],
            [150, 140],
          ],
          { duration: 30, transition: 'ease' },
        ),
      ),
    ).toBe(true)
  })

  it('resolves true for the moves that land at once', async () => {
    const camera = setup()
    expect(await camera.flyTo({ zoom: 2, duration: 0 })).toBe(true)
    expect(await camera.easeTo({ zoom: 3, duration: 0 })).toBe(true)
    expect(
      await camera.fitBounds(
        [
          [100, 100],
          [150, 140],
        ],
        { transition: 'jump' },
      ),
    ).toBe(true)
  })

  it('resolves false when stopped on the way, and leaves the camera where it stopped', async () => {
    const camera = setup()
    const move = camera.flyTo({ zoom: 4, duration: 5000 })
    await aFrame()
    camera.stop()
    expect(await within(move)).toBe(false)
    expect(camera.state.k).toBeGreaterThan(1)
    expect(camera.state.k).toBeLessThan(4)
    expect(camera.animating).toBe(false)
  })

  it('resolves the superseded move false and the one that replaced it true', async () => {
    const camera = setup()
    const first = camera.easeTo({ zoom: 4, duration: 5000 })
    await aFrame()
    const second = camera.easeTo({ zoom: 2, duration: 30 })
    expect(await within(first)).toBe(false)
    expect(await within(second)).toBe(true)
    expect(camera.state.k).toBe(2)
  })

  it('resolves false when a jump cuts a move short', async () => {
    const camera = setup()
    const move = camera.flyTo({ zoom: 4, duration: 5000 })
    await aFrame()
    camera.jumpTo({ zoom: 2 })
    expect(await within(move)).toBe(false)
  })

  it('resolves false for a target that goes nowhere', async () => {
    const camera = setup()
    expect(await camera.flyTo({})).toBe(false)
    expect(await camera.easeTo({})).toBe(false)
  })

  it('lands exactly on the target, not a rounding error beside it', async () => {
    // The zoom-and-pan arc at t = 1 is floating point. A move to a view should
    // leave the camera equal to the same view jumped to, so two ways of getting
    // to one place compare equal.
    const target = { center: [37.3, -11.9] as [number, number], zoom: 3.7 }
    const jumped = setup()
    jumped.jumpTo(target)
    for (const move of ['flyTo', 'easeTo'] as const) {
      const camera = setup()
      expect(await within(camera[move]({ ...target, duration: 30 }))).toBe(true)
      expect(camera.state).toEqual(jumped.state)
    }
  })
})

describe('a move started or stopped from inside a frame', () => {
  // Every frame of a move tells the host, and the host fires the public
  // `viewChange`, `zoom` and `rotate` events from there. A handler that starts
  // or stops a move is therefore running inside the old move's frame, and the
  // old loop must not carry on afterwards as if nothing had happened.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 250))

  /** A camera whose host calls `hook` on the first change and never again. */
  function hooked(hook: (camera: Camera) => void, on: 'change' | 'rotate' = 'change'): Camera {
    const viewport = new Viewport({ width: 400, height: 300 })
    viewport.setProjection(on === 'rotate' ? 'orthographic' : 'equirectangular')
    viewport.fit({ type: 'Sphere' }, 0)
    let fired = false
    const once = () => {
      if (fired) return
      fired = true
      hook(camera)
    }
    const camera: Camera = new Camera({
      viewport,
      onChange: on === 'change' ? once : () => {},
      onRotate: on === 'rotate' ? once : undefined,
    })
    return camera
  }

  it('leaves a jump made from a frame landed, instead of dragging the camera back', async () => {
    const camera = hooked((c) => c.jumpTo({ zoom: 2 }))
    const first = camera.easeTo({ zoom: 4, duration: 100 })
    expect(await within(first)).toBe(false)
    await settle()
    expect(camera.state.k).toBe(2)
    expect(camera.animating).toBe(false)
  })

  it('resolves a move started from a frame true only once that move has landed', async () => {
    let second: Promise<boolean> | null = null
    const camera = hooked((c) => {
      second = c.easeTo({ zoom: 3, duration: 150 })
    })
    const first = camera.easeTo({ zoom: 2, duration: 30 })
    expect(await within(first)).toBe(false)
    expect(second).not.toBeNull()
    expect(await within(second!, 400)).toBe(true)
    expect(camera.state.k).toBe(3)
  })

  it('stops a move that was started from a frame when stop() is called', async () => {
    const camera = hooked((c) => void c.easeTo({ zoom: 3, duration: 800 }))
    void camera.easeTo({ zoom: 2, duration: 800 })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(camera.animating).toBe(true)
    camera.stop()
    expect(camera.animating).toBe(false)
    const stopped = camera.state.k
    await settle()
    expect(camera.state.k).toBe(stopped)
  })

  it('does not finish the old frame over a jump made while the sphere turned', async () => {
    // The turn is written before the zoom and pan in each frame, so a handler
    // of the turn runs with half of the old frame still to come.
    for (const move of ['easeTo', 'flyTo'] as const) {
      const camera = hooked((c) => c.jumpTo({ zoom: 2 }), 'rotate')
      const first = camera[move]({ rotate: [90, 0, 0], zoom: 4, duration: 100 })
      expect(await within(first)).toBe(false)
      await settle()
      expect(camera.state.k).toBe(2)
      expect(camera.viewport.rotation[0]).toBeLessThan(45)
    }
  })

  it('does not finish a jump over a move made while the jump turned the sphere', async () => {
    const camera = hooked((c) => c.jumpTo({ zoom: 3 }), 'rotate')
    camera.jumpTo({ rotate: [90, 0, 0], zoom: 2 })
    expect(camera.state.k).toBe(3)
  })
})

describe('framing below the minimum zoom', () => {
  // A box bigger than the plot can show at the minimum zoom. The fit wants a
  // scale under it, and the clamp then raised the scale while keeping the
  // translate worked out for the smaller one, so the box landed off centre.
  const huge: [[number, number], [number, number]] = [
    [-2000, -1500],
    [2400, 1800],
  ]
  const middleOf = (camera: Camera) => {
    const { k, x, y } = camera.state
    return [x + ((huge[0][0] + huge[1][0]) / 2) * k, y + ((huge[0][1] + huge[1][1]) / 2) * k]
  }

  it('clamps to the minimum and keeps the box centred', async () => {
    const camera = setup()
    await camera.fitBounds(huge, { transition: 'jump' })
    expect(camera.state.k).toBe(camera.options.minZoom)
    const [sx, sy] = middleOf(camera)
    expect(sx).toBeCloseTo(200, 6)
    expect(sy).toBeCloseTo(150, 6)
  })

  it('does the same for a bounds target, animated or not', async () => {
    for (const move of ['jumpTo', 'easeTo', 'flyTo'] as const) {
      const camera = setup()
      await within(Promise.resolve(camera[move]({ bounds: huge, duration: 30 })))
      expect(camera.state.k).toBe(camera.options.minZoom)
      const [sx, sy] = middleOf(camera)
      expect(sx).toBeCloseTo(200, 6)
      expect(sy).toBeCloseTo(150, 6)
    }
  })

  it('keeps the middle of the padded area, not the plot, under uneven padding', () => {
    const camera = setup()
    const next = camera.cameraForBounds(huge, {
      padding: { left: 100, top: 0, right: 0, bottom: 0 },
    })
    expect(next.k).toBe(camera.options.minZoom)
    const cx = (huge[0][0] + huge[1][0]) / 2
    expect(next.x + cx * next.k).toBeCloseTo(100 + 300 / 2, 6)
  })

  it('leaves a fit inside the range exactly as the viewport computes it', () => {
    const camera = setup()
    const box: [[number, number], [number, number]] = [
      [100, 100],
      [150, 140],
    ]
    expect(camera.cameraForBounds(box)).toEqual(
      camera.viewport.cameraForBounds(box, { padding: 24, maxZoom: camera.options.maxZoom }),
    )
  })
})

describe('easing names', () => {
  it('falls back rather than treating an inherited property as an easing', async () => {
    const { resolveEase, EASINGS } = await import('../src/utils/easing')
    for (const name of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(resolveEase(name)).toBe(EASINGS.cubicInOut)
    }
    expect(resolveEase('quadIn')).toBe(EASINGS.quadIn)
  })
})
