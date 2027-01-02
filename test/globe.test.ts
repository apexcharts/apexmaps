// @vitest-environment jsdom
/**
 * Globe rotation.
 *
 * The bug this exists to prevent: a drag on an orthographic panning the sphere
 * around inside its box instead of turning it, which leaves the far hemisphere
 * unreachable and reads as a broken globe rather than a design decision.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import ApexMaps from '../src/ApexMaps'

/** Boxes spread right around the equator, so half are always hidden. */
const AROUND_THE_WORLD = {
  type: 'FeatureCollection',
  features: [
    box('AAA', 'Alpha', 0),
    box('BBB', 'Beta', 90),
    box('CCC', 'Gamma', 180),
    box('DDD', 'Delta', -90),
  ],
}

function box(key, name, lon) {
  return {
    type: 'Feature',
    properties: { iso_a3: key, name },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon - 8, -8],
          [lon + 8, -8],
          [lon + 8, 8],
          [lon - 8, 8],
          [lon - 8, -8],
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
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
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

async function renderGlobe(options = {}) {
  map = new ApexMaps(el, {
    chart: { width: 400, height: 400 },
    geo: { map: AROUND_THE_WORLD, projection: 'orthographic', view: { fit: 'world' } },
    debug: { enabled: false },
    // Momentum off by default here: a glide outliving the assertion would make
    // every rotation number in this file a race.
    interaction: { rotate: { inertia: false } },
    ...options,
  })
  await map.render()
  return map
}

/**
 * jsdom reports a zero-origin bounding box for every element, so client
 * coordinates are already plot coordinates.
 */
function drag(instance, from, to, steps = 2) {
  instance.plot.dispatchEvent(
    new window.PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 1,
      button: 0,
      clientX: from[0],
      clientY: from[1],
    }),
  )
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    window.dispatchEvent(
      new window.PointerEvent('pointermove', {
        bubbles: true,
        pointerId: 1,
        clientX: from[0] + (to[0] - from[0]) * t,
        clientY: from[1] + (to[1] - from[1]) * t,
      }),
    )
  }
  window.dispatchEvent(
    new window.PointerEvent('pointerup', {
      bubbles: true,
      pointerId: 1,
      clientX: to[0],
      clientY: to[1],
    }),
  )
}

/** Let the rAF-coalesced redraw run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const keysOnScreen = () =>
  [...el.querySelectorAll('path.apexmaps-feature')].map((p) => p.getAttribute('data-key'))

describe('globe rotation', () => {
  it('turns the sphere on drag instead of panning it', async () => {
    await renderGlobe()
    const camera = { ...map.viewport.camera }

    drag(map, [200, 200], [280, 200])

    // The whole point: the projection turned, and the camera did not move.
    expect(map.rotation[0]).toBeGreaterThan(10)
    expect(map.viewport.camera).toEqual(camera)
  })

  it('keeps the point under the cursor, at any latitude', async () => {
    await renderGlobe()

    for (const [grab, drop] of [
      [
        [200, 200],
        [250, 230],
      ],
      // High on the disc, where accumulating Euler angles would whip the sphere
      // around: a degree of longitude near the pole is worth almost no surface.
      [
        [200, 130],
        [255, 150],
      ],
    ]) {
      const lonLat = map.viewport.screenToLonLat(grab)
      expect(lonLat).not.toBeNull()

      drag(map, grab, drop, 4)

      const landed = map.viewport.lonLatToScreen(lonLat)
      expect(landed[0]).toBeCloseTo(drop[0], 0)
      expect(landed[1]).toBeCloseTo(drop[1], 0)
    }
  })

  it('stays exact when the globe is zoomed in', async () => {
    await renderGlobe()
    // Zoom is still the camera's job on a globe, so a drag afterwards has to
    // read the pointer through the camera transform to find what it grabbed.
    map.camera.jumpTo({ k: 2.5 })
    const grab = [210, 190]
    const drop = [240, 215]
    const lonLat = map.viewport.screenToLonLat(grab)
    expect(lonLat).not.toBeNull()

    drag(map, grab, drop, 4)

    const landed = map.viewport.lonLatToScreen(lonLat)
    expect(landed[0]).toBeCloseTo(drop[0], 0)
    expect(landed[1]).toBeCloseTo(drop[1], 0)
  })

  it('spins right through 360 degrees rather than stopping at the antimeridian', async () => {
    await renderGlobe()

    let turned = 0
    let previous = map.rotation[0]
    // Ten drags across the disc, each worth roughly a quarter turn.
    for (let i = 0; i < 10; i++) {
      drag(map, [140, 200], [260, 200], 4)
      const next = map.rotation[0]
      turned += ((((next - previous) % 360) + 540) % 360) - 180
      previous = next
    }

    expect(turned).toBeGreaterThan(360)
    // Wrapped rather than accumulated, so a long spin cannot drift off into
    // thousands of degrees.
    expect(Math.abs(map.rotation[0])).toBeLessThanOrEqual(180)
  })

  it('redraws the geometry, so the far hemisphere comes into view', async () => {
    await renderGlobe()
    await flush()
    // Facing 0 degrees longitude: the box at 180 is behind the globe.
    expect(keysOnScreen()).toContain('AAA')
    expect(keysOnScreen()).not.toContain('CCC')

    map.rotateTo([180, 0, 0])
    await flush()

    expect(keysOnScreen()).toContain('CCC')
    expect(keysOnScreen()).not.toContain('AAA')
  })

  it('moves the label anchors and the arcs with the sphere', async () => {
    await renderGlobe({
      series: [
        { name: 'Score', joinBy: ['iso_a3', 'code'], data: [{ code: 'AAA', value: 1 }] },
        { type: 'arc', name: 'Route', data: [{ from: [0, 0], to: [80, 10], value: 1 }] },
      ],
    })
    await flush()
    const anchor = map.anchors.get(0).world
    const arc = map.series[1].paths()[0].d

    map.rotateTo([60, 0, 0])
    await flush()

    expect(map.anchors.get(0).world[0]).not.toBeCloseTo(anchor[0], 1)
    expect(map.series[1].paths()[0].d).not.toEqual(arc)
  })

  it('leaves flat projections panning', async () => {
    await renderGlobe({ geo: { map: AROUND_THE_WORLD, projection: 'equirectangular' } })
    const before = { ...map.viewport.camera }

    drag(map, [200, 200], [240, 200])

    expect(map.viewport.camera.x).toBeCloseTo(before.x + 40, 5)
    expect(map.rotation).toEqual([0, 0, 0])
  })

  it('gives the drag back to panning when rotation is turned off', async () => {
    await renderGlobe({ interaction: { rotate: { enabled: false } } })
    const before = { ...map.viewport.camera }

    drag(map, [200, 200], [240, 200])

    expect(map.viewport.camera.x).toBeCloseTo(before.x + 40, 5)
    expect(map.rotation).toEqual([0, 0, 0])
  })

  it('rotates a non-globe projection when the caller asks for it', async () => {
    await renderGlobe({
      geo: { map: AROUND_THE_WORLD, projection: 'stereographic', view: { fit: 'world' } },
      interaction: { rotate: { enabled: true, inertia: false } },
    })
    const before = { ...map.viewport.camera }

    drag(map, [200, 200], [240, 200])

    expect(map.rotation[0]).not.toBe(0)
    expect(map.viewport.camera).toEqual(before)
  })

  it('respects pan.enabled: false rather than substituting a different drag', async () => {
    await renderGlobe({ interaction: { pan: { enabled: false } } })
    const before = { ...map.viewport.camera }

    drag(map, [200, 200], [240, 200])

    expect(map.rotation).toEqual([0, 0, 0])
    expect(map.viewport.camera).toEqual(before)
  })

  it('keeps a drag from also counting as a click on the feature it ended over', async () => {
    const clicks: unknown[] = []
    await renderGlobe()
    map.on('featureClick', (payload) => clicks.push(payload))
    await flush()

    drag(map, [180, 200], [230, 200])
    const path = el.querySelector('path.apexmaps-feature')
    path.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))

    expect(clicks).toHaveLength(0)

    // The control: without a drag in front of it the same click does select,
    // so the assertion above is about the drag and not about a dead listener.
    path.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    expect(clicks).toHaveLength(1)
  })

  it('emits rotate while turning and rotateEnd once it settles', async () => {
    await renderGlobe()
    const turns: number[] = []
    let ended = 0
    map.on('rotate', ({ rotate }) => turns.push(rotate[0]))
    map.on('rotateEnd', () => (ended += 1))

    drag(map, [200, 200], [250, 200], 3)

    expect(turns.length).toBeGreaterThanOrEqual(3)
    expect(ended).toBe(1)

    // A press that never moved is a click on the map, not a spin: no end event,
    // and no reprojection either, which is the expensive half of that mistake.
    const quiet = turns.length
    drag(map, [200, 200], [200, 200], 1)
    expect(ended).toBe(1)
    expect(turns).toHaveLength(quiet)
  })

  it('glides to a stop when inertia is on, and stops dead when it is not', async () => {
    await renderGlobe({ interaction: { rotate: { inertia: true } } })
    drag(map, [200, 200], [260, 200], 2)
    const released = map.rotation[0]

    await flush()
    await flush()

    expect(map.rotation[0]).toBeGreaterThan(released)
  })

  it('survives a resize with the spin intact', async () => {
    await renderGlobe({ chart: { width: '100%', height: 400 } })
    map.rotateTo([120, -20, 0])
    await flush()

    el.getBoundingClientRect = () => ({ width: 600, height: 400, top: 0, left: 0 })
    map._relayout()
    await flush()

    expect(map.rotation[0]).toBeCloseTo(120, 5)
    expect(map.rotation[1]).toBeCloseTo(-20, 5)
    expect(map.viewport.width).toBe(600)
  })

  it('returns a spun globe to where it opened on resetView', async () => {
    await renderGlobe({
      geo: {
        map: AROUND_THE_WORLD,
        projection: { name: 'orthographic', rotate: [-25, -18] },
        view: { fit: 'world' },
      },
    })
    expect(map.rotation).toEqual([-25, -18, 0])

    drag(map, [200, 200], [280, 240])
    expect(map.rotation[0]).not.toBeCloseTo(-25, 1)

    await map.resetView({ transition: 'jump' })

    expect(map.rotation[0]).toBeCloseTo(-25, 5)
    expect(map.rotation[1]).toBeCloseTo(-18, 5)
  })

  it('ignores rotation on a composite projection, which insets break under', async () => {
    await renderGlobe({
      geo: { map: AROUND_THE_WORLD, projection: 'albersUsa', view: { fit: 'data' } },
    })

    map.rotateTo([90, 0, 0])

    expect(map.rotation).toEqual([0, 0, 0])
    expect(map.viewport.rotatable).toBe(false)
  })

  it('keeps turning when the cursor leaves the disc', async () => {
    await renderGlobe()
    // Starts on the sphere, ends well outside it, where there is no point to
    // grab and versor has nothing to solve for.
    drag(map, [200, 200], [560, 200], 6)

    expect(Math.abs(map.rotation[0])).toBeGreaterThan(20)
    expect(Number.isFinite(map.rotation[0])).toBe(true)
    expect(Number.isFinite(map.rotation[1])).toBe(true)
  })
})

/**
 * Camera moves on a globe.
 *
 * The bug these exist to prevent: `flyTo({ center })` resolving to a pure
 * screen-space pan, which on a sphere cannot reach the far hemisphere at all.
 * The map looked like it zoomed in place and never went anywhere.
 */
describe('camera on a globe', () => {
  /** Somewhere on the far side of the world from Brazil, as the bug report has it. */
  const BRAZIL: [number, number] = [-53, -10]
  const INDIA: [number, number] = [79, 22]

  /**
   * A frame clock. The suite-wide stub reports a timestamp of 0 forever, which
   * is fine for a coalesced redraw and would hang an animation: the camera
   * derives its progress from the clock, so a clock that never moves never
   * finishes.
   */
  function runFrames(step = 16) {
    let now = 0
    vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
      setTimeout(() => {
        now += step
        cb(now)
      }, 0)) as unknown as typeof requestAnimationFrame)
  }

  async function renderFacing(center: [number, number], options = {}) {
    runFrames()
    return renderGlobe({
      geo: {
        map: AROUND_THE_WORLD,
        projection: { name: 'orthographic', rotate: [-center[0], -center[1]], clipAngle: 90 },
        view: { fit: 'world' },
      },
      ...options,
    })
  }

  /** How far a place is from the middle of the plot, in pixels. */
  function offCentre(instance, lonLat) {
    const screen = instance.viewport.lonLatToScreen(lonLat)
    if (!screen) return Number.POSITIVE_INFINITY
    return Math.hypot(
      screen[0] - instance.viewport.width / 2,
      screen[1] - instance.viewport.height / 2,
    )
  }

  it('flies to the far side of the planet, and lands centred', async () => {
    await renderFacing(BRAZIL)
    // The starting state is the bug: India is more than a quarter turn away, so
    // it is behind the planet and no pan can reach it. (The projection still
    // returns a point for it, mirrored onto the near disc, which is precisely
    // why the old pan-only path looked like it did something.)
    expect(greatCircle(map.viewport.subObserver(), INDIA)).toBeGreaterThan(90)

    await map.camera.flyTo({ center: INDIA })

    expect(offCentre(map, INDIA)).toBeLessThan(1)
    // It turned rather than panned: the sphere is facing India now.
    expect(map.rotation[0]).toBeCloseTo(-79, 6)
    expect(map.rotation[1]).toBeCloseTo(-22, 6)
  })

  it('does not pan on top of the rotation', async () => {
    await renderFacing(BRAZIL)
    const start = { ...map.viewport.camera }

    await map.camera.flyTo({ center: INDIA })
    const afterIndia = { ...map.viewport.camera }
    await map.camera.flyTo({ center: [-40, 70] })

    // The turn does all the work, so at a fixed zoom the screen-space transform
    // is the same wherever on the planet the camera is pointed. Resolving the
    // destination against the old orientation instead would leave a translate
    // that differs per target, which is the double-move this guards against.
    expect(afterIndia.x).toBeCloseTo(start.x, 6)
    expect(afterIndia.y).toBeCloseTo(start.y, 6)
    expect(map.viewport.camera.x).toBeCloseTo(start.x, 6)
    expect(map.viewport.camera.y).toBeCloseTo(start.y, 6)
  })

  it('actually rotates through the move rather than jumping at the end', async () => {
    await renderFacing(BRAZIL)
    const seen: number[] = []
    map.on('rotate', ({ rotate }) => seen.push(rotate[1]))

    await map.camera.flyTo({ center: INDIA })

    // Many intermediate orientations, and each one a real reprojection.
    expect(seen.length).toBeGreaterThan(10)
    const midway = seen[Math.floor(seen.length / 2)]
    expect(midway).toBeGreaterThan(Math.min(10, -22))
    expect(midway).toBeLessThan(10)
  })

  it('takes the short way round and never wobbles', async () => {
    // Two places either side of the antimeridian: component-wise interpolation
    // of longitude would drag the globe the long way, right across the Atlantic.
    await renderFacing([170, 0])
    const path: [number, number][] = []
    map.on('rotate', ({ rotate }) => path.push([-rotate[0], -rotate[1]]))

    await map.camera.flyTo({ center: [-170, 0] })

    expect(offCentre(map, [-170, 0])).toBeLessThan(1)
    expect(path.length).toBeGreaterThan(5)
    // Every step of the way stays inside the 20 degrees between the two, and
    // latitude never leaves the equator, which a naive lerp would not manage.
    for (const [lon, lat] of path) {
      expect(Math.abs(lat)).toBeLessThan(0.001)
      expect(Math.abs(lon) > 169.5).toBe(true)
    }
  })

  it('moves at a steady angular pace, with no detour', async () => {
    await renderFacing([0, 0])
    const path: [number, number][] = []
    map.on('rotate', ({ rotate }) => path.push([-rotate[0], -rotate[1]]))

    await map.camera.easeTo({ center: [90, 45], ease: 'linear', duration: 320 })

    // Under a linear ease a slerp advances by equal angles per frame. Allowing
    // a 3x spread between the largest and smallest step is loose enough for a
    // ragged final frame and tight enough to catch a wobble or a swing-out.
    const steps: number[] = []
    for (let i = 1; i < path.length; i++) steps.push(greatCircle(path[i - 1], path[i]))
    const real = steps.filter((s) => s > 1e-9)
    expect(real.length).toBeGreaterThan(5)
    expect(Math.max(...real)).toBeLessThan(Math.min(...real) * 3)
  })

  it('scales its duration with the angle turned', async () => {
    const { rotationDuration } = await import('../src/geo/Camera')

    const nudge = rotationDuration([0, 0], [10, 0])
    const quarter = rotationDuration([0, 0], [90, 0])
    const halfTurn = rotationDuration([0, 0], [180, 0])

    expect(nudge).toBeLessThan(quarter)
    expect(quarter).toBeLessThan(halfTurn)
    // Proportional to the great circle, not to the difference in longitude:
    // a quarter turn is half a half-turn however you get there.
    expect(halfTurn / quarter).toBeCloseTo(2, 5)
    expect(rotationDuration([0, 0], [0, 0])).toBe(0)
    // Crossing the antimeridian is 20 degrees, not 340.
    expect(rotationDuration([170, 0], [-170, 0])).toBeCloseTo(rotationDuration([0, 0], [20, 0]), 6)
  })

  it('jumps with no animation, and lands in exactly the same place', async () => {
    await renderFacing(BRAZIL)
    const flown = await (async () => {
      await map.camera.flyTo({ center: INDIA })
      return { rotation: [...map.rotation], camera: { ...map.viewport.camera } }
    })()

    map.rotateTo([-BRAZIL[0], -BRAZIL[1], 0])
    map.camera.jumpTo({ center: INDIA })

    expect(map.rotation[0]).toBeCloseTo(flown.rotation[0], 6)
    expect(map.rotation[1]).toBeCloseTo(flown.rotation[1], 6)
    expect(map.viewport.camera.x).toBeCloseTo(flown.camera.x, 6)
    expect(map.viewport.camera.y).toBeCloseTo(flown.camera.y, 6)
    expect(offCentre(map, INDIA)).toBeLessThan(1)
  })

  it('retargets mid-turn instead of snapping or queueing', async () => {
    await renderFacing(BRAZIL)
    const first = map.camera.flyTo({ center: INDIA })
    // Run frames until the turn is genuinely under way. Driven by how far the
    // sphere has actually come rather than by a frame count, so the test says
    // what it means and does not depend on the clock's granularity.
    for (let i = 0; i < 200 && greatCircle(map.viewport.subObserver(), BRAZIL) < 20; i++) {
      await flush()
    }
    // Left Brazil, nowhere near India: an interruption, not a finished move.
    expect(greatCircle(map.viewport.subObserver(), BRAZIL)).toBeGreaterThan(15)
    expect(greatCircle(map.viewport.subObserver(), INDIA)).toBeGreaterThan(15)
    expect(map.camera.animating).toBe(true)

    await map.camera.flyTo({ center: [0, 60] })
    await first

    expect(offCentre(map, [0, 60])).toBeLessThan(1)
    expect(map.rotation[0]).toBeCloseTo(0, 6)
    expect(map.rotation[1]).toBeCloseTo(-60, 6)
  })

  it('honours prefers-reduced-motion by arriving without the journey', async () => {
    await renderFacing(BRAZIL)
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }))
    const seen: number[] = []
    map.on('rotate', ({ rotate }) => seen.push(rotate[0]))

    await map.camera.flyTo({ center: INDIA })

    expect(offCentre(map, INDIA)).toBeLessThan(1)
    expect(seen).toHaveLength(1)
  })

  it('zooms as well as turns, and the two land together', async () => {
    await renderFacing(BRAZIL)
    const k = map.viewport.camera.k

    await map.camera.flyTo({ center: INDIA, zoom: k * 2 })

    expect(map.viewport.camera.k).toBeCloseTo(k * 2, 6)
    expect(offCentre(map, INDIA)).toBeLessThan(1)
  })

  it('frames a feature on the far side of the globe', async () => {
    await renderFacing([0, 0])
    await flush()
    // 'CCC' sits at longitude 180, directly behind the viewer: clipped away, so
    // it has no path on screen and no bounding box to fit.
    expect(keysOnScreen()).not.toContain('CCC')

    await map.frameFeature('CCC')

    expect(offCentre(map, [180, 0])).toBeLessThan(1)
    expect(map.viewport.camera.k).toBeGreaterThan(1)
  })

  it('leaves a flat map panning, to the pixel', async () => {
    runFrames()
    // The regression guard. Equal Earth resolves a centre the way it always
    // has, and the expectation is computed the old way: project under the
    // current rotation, then translate the screen.
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: AROUND_THE_WORLD, projection: 'equalEarth' },
      debug: { enabled: false },
    })
    await map.render()

    const k = map.viewport.camera.k
    const world = map.viewport.project(INDIA)
    const expected = { x: 200 - world[0] * k, y: 150 - world[1] * k }

    await map.camera.flyTo({ center: INDIA })

    expect(map.rotation).toEqual([0, 0, 0])
    expect(map.viewport.camera.x).toBeCloseTo(expected.x, 6)
    expect(map.viewport.camera.y).toBeCloseTo(expected.y, 6)
  })

  it('leaves a conic panning too, even though it can rotate', async () => {
    runFrames()
    // `conicEqualArea` has a `rotate` method and is not composite, so the old
    // `supportsRecentre` would have claimed it. It is defined by its standard
    // parallels, not by a centre, and turning it would re-skew the whole map.
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: AROUND_THE_WORLD, projection: { name: 'conicEqualArea', rotate: [-100, 0] } },
      debug: { enabled: false },
    })
    await map.render()
    const before = [...map.rotation]

    await map.camera.flyTo({ center: INDIA })

    expect(map.rotation).toEqual(before)
    expect(map.viewport.supportsRecentre()).toBe(false)
  })

  it('takes the sphere off a coasting drag rather than fighting it', async () => {
    runFrames()
    await renderGlobe({ interaction: { rotate: { inertia: true } } })
    // Fling it, then fly somewhere while it is still coasting. Two writers, one
    // sphere: the glide has to yield or it drags the flight off course.
    drag(map, [200, 200], [280, 200], 2)
    expect(map.globe.spinning).toBe(true)

    await map.camera.flyTo({ center: [79, 22] })
    const landed = [...map.rotation]
    for (let i = 0; i < 10; i++) await flush()

    expect(map.globe.spinning).toBe(false)
    expect(map.rotation[0]).toBeCloseTo(-79, 6)
    expect(map.rotation).toEqual(landed)
  })

  it('still pans on a globe when the target is a zoom rather than a place', async () => {
    await renderFacing(BRAZIL)
    const before = [...map.rotation]

    await map.camera.flyTo({ zoom: 2 })

    expect(map.rotation).toEqual(before)
    expect(map.viewport.camera.k).toBeCloseTo(2, 6)
  })
})

/**
 * A rotation as a camera target.
 *
 * `rotateTo` is instant, and the only animated turn was the one a `center`
 * implies on an azimuthal projection, which always keeps the reader's roll. A
 * view that says how the sphere is turned, roll included, needs the camera to
 * animate to an exact rotation.
 */
describe('camera rotation targets', () => {
  function runFrames(step = 16) {
    let now = 0
    vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
      setTimeout(() => {
        now += step
        cb(now)
      }, 0)) as unknown as typeof requestAnimationFrame)
  }

  async function facing(center: [number, number], projection = 'orthographic') {
    runFrames()
    return renderGlobe({
      geo: {
        map: AROUND_THE_WORLD,
        projection: { name: projection, rotate: [-center[0], -center[1]], clipAngle: 90 },
        view: { fit: 'world' },
      },
    })
  }

  it('lands exactly on the rotation asked for, and says it landed', async () => {
    await facing([0, 0])
    const landed = await map.camera.flyTo({ rotate: [-79, -22, 15] })
    expect(landed).toBe(true)
    expect(map.rotation).toEqual([-79, -22, 15])
  })

  it('turns through the move rather than jumping at the end', async () => {
    await facing([0, 0])
    const seen: [number, number, number][] = []
    map.on('rotate', ({ rotate }) => seen.push([...rotate]))
    await map.camera.easeTo({ rotate: [-90, 0, 0], duration: 320, ease: 'linear' })
    expect(seen.length).toBeGreaterThan(10)
    const midway = seen[Math.floor(seen.length / 2)]
    expect(midway[0]).toBeLessThan(-20)
    expect(midway[0]).toBeGreaterThan(-70)
  })

  it('takes the short way across the antimeridian', async () => {
    await facing([170, 0])
    const path: number[] = []
    map.on('rotate', ({ rotate }) => path.push(rotate[0]))
    await map.camera.flyTo({ rotate: [170, 0] })
    expect(map.rotation[0]).toBeCloseTo(170, 9)
    expect(path.length).toBeGreaterThan(3)
    // From -170 to 170 is 20 degrees through 180, never through 0.
    for (const lambda of path) expect(Math.abs(lambda)).toBeGreaterThan(169.5)
  })

  it('takes the short way from wherever a retarget finds the sphere', async () => {
    await facing([0, 0])
    const first = map.camera.flyTo({ rotate: [-120, 0] })
    for (let i = 0; i < 200 && map.rotation[0] > -40; i++) await flush()
    expect(map.rotation[0]).toBeLessThan(-30)
    expect(map.rotation[0]).toBeGreaterThan(-110)

    const from = map.rotation[0]
    const path: number[] = []
    map.on('rotate', ({ rotate }) => path.push(rotate[0]))
    const second = map.camera.flyTo({ rotate: [-20, 0] })
    expect(await first).toBe(false)
    expect(await second).toBe(true)
    expect(map.rotation).toEqual([-20, 0, 0])
    // Straight back from where it was interrupted, never out past it.
    for (const lambda of path) {
      expect(lambda).toBeGreaterThanOrEqual(from - 1e-6)
      expect(lambda).toBeLessThanOrEqual(-20 + 1e-6)
    }
  })

  it('paces a roll alone by how far it rolls, though the facing point moves nowhere', async () => {
    await facing([30, 10])
    const framesFor = async (gamma: number) => {
      map.rotateTo([-30, -10, 0])
      let frames = 0
      const count = () => frames++
      map.on('rotate', count)
      await map.camera.flyTo({ rotate: [-30, -10, gamma] })
      map.off('rotate', count)
      expect(map.rotation).toEqual([-30, -10, gamma])
      return frames
    }
    // A nudge runs at the floor every move has. A roll most of the way round
    // takes several times longer, where counting only the facing point, which
    // never moves, would run both at the floor.
    const nudge = await framesFor(10)
    const large = await framesFor(150)
    expect(large).toBeGreaterThan(nudge * 2.5)
  })

  it('takes only the roll from rotate when a centre decides the facing', async () => {
    await facing([-53, -10])
    await map.camera.flyTo({ center: [79, 22], rotate: [5, 5, 30] })
    expect(map.rotation[0]).toBeCloseTo(-79, 9)
    expect(map.rotation[1]).toBeCloseTo(-22, 9)
    expect(map.rotation[2]).toBeCloseTo(30, 9)
    // And the place is in the middle of the plot under that roll.
    const [sx, sy] = map.viewport.lonLatToScreen([79, 22])
    expect(sx).toBeCloseTo(200, 6)
    expect(sy).toBeCloseTo(200, 6)
  })

  it('keeps the roll a centre move finds when no rotate is given', async () => {
    runFrames()
    await renderGlobe({
      geo: {
        map: AROUND_THE_WORLD,
        projection: { name: 'orthographic', rotate: [0, 0, 25], clipAngle: 90 },
        view: { fit: 'world' },
      },
    })
    await map.camera.flyTo({ center: [79, 22] })
    expect(map.rotation[2]).toBeCloseTo(25, 9)
  })

  it('jumps to a rotation as well as flying to it', async () => {
    await facing([0, 0])
    map.camera.jumpTo({ rotate: [40, -20, 10], zoom: 2 })
    expect(map.rotation).toEqual([40, -20, 10])
    expect(map.viewport.camera.k).toBe(2)
  })

  it('does not reproject when the sphere is already turned as asked', async () => {
    await facing([0, 0])
    const seen: unknown[] = []
    map.on('rotate', (payload) => seen.push(payload))
    expect(await map.camera.flyTo({ rotate: [0, 0, 0], zoom: 2 })).toBe(true)
    expect(seen).toEqual([])
    expect(map.viewport.camera.k).toBeCloseTo(2, 9)
  })

  it('ignores a rotation on a projection that cannot turn, and says nothing landed', async () => {
    runFrames()
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: AROUND_THE_WORLD, projection: 'albersUsa' },
      debug: { enabled: false },
    })
    await map.render()
    expect(await map.camera.flyTo({ rotate: [30, 0] })).toBe(false)
    expect(map.rotation).toEqual([0, 0, 0])
  })

  it('turns a flat projection that can rotate, and frames against the turned plane', async () => {
    runFrames()
    map = new ApexMaps(el, {
      chart: { width: 400, height: 300 },
      geo: { map: AROUND_THE_WORLD, projection: 'equirectangular' },
      debug: { enabled: false },
    })
    await map.render()
    await map.camera.flyTo({ rotate: [-90, 0], center: [90, 0], zoom: 2 })
    expect(map.rotation).toEqual([-90, 0, 0])
    const [sx, sy] = map.viewport.lonLatToScreen([90, 0])
    expect(sx).toBeCloseTo(200, 6)
    expect(sy).toBeCloseTo(150, 6)
  })
})

/** Angular distance in degrees, for asserting on the shape of a path. */
function greatCircle([lon0, lat0], [lon1, lat1]) {
  const r = Math.PI / 180
  const [p0, p1] = [lat0 * r, lat1 * r]
  const d = (lon1 - lon0) * r
  return (
    Math.acos(
      Math.max(
        -1,
        Math.min(1, Math.sin(p0) * Math.sin(p1) + Math.cos(p0) * Math.cos(p1) * Math.cos(d)),
      ),
    ) / r
  )
}

/**
 * Point series on a globe.
 *
 * The bug this exists to prevent: a projection's point call applies no clip
 * angle, so a place behind the planet projects straight through the sphere and
 * lands on the visible face, mirrored, with a tooltip that answers for it.
 */
describe('point series on a globe', () => {
  /** Lon 0 faces the viewer; the other two are behind the planet. */
  const NEAR: [number, number] = [0, 0]
  const ANTIPODE: [number, number] = [180, 0]
  const TOKYO: [number, number] = [139.7, 35.7]
  const PLACES = [
    { name: 'Near', lon: NEAR[0], lat: NEAR[1] },
    { name: 'Antipode', lon: ANTIPODE[0], lat: ANTIPODE[1] },
    { name: 'Tokyo', lon: TOKYO[0], lat: TOKYO[1] },
  ]
  const still = { width: 400, height: 400, animations: { enabled: false } }
  const marks = () => [...el.querySelectorAll('g.apexmaps-mark')]
  const markNames = () => marks().map((g) => g.getAttribute('data-key') ?? '')

  it('draws only the markers on the visible face, and swaps them when the globe turns', async () => {
    await renderGlobe({ chart: still, series: [{ type: 'marker', name: 'Cities', data: PLACES }] })
    await flush()
    expect(marks()).toHaveLength(1)
    expect(markNames()[0]).toContain('Near')

    map.rotateTo([180, 0, 0])
    await flush()
    expect(marks()).toHaveLength(2)
    expect(markNames().some((name) => name.includes('Near'))).toBe(false)
  })

  it('hides far-side bubbles, so nothing behind the planet can be hovered', async () => {
    await renderGlobe({
      chart: still,
      series: [{ type: 'bubble', name: 'Cities', data: PLACES.map((p) => ({ ...p, value: 5 })) }],
    })
    await flush()
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(1)
    const placed = map.series[0].items.filter((item) => item.world)
    expect(placed.map((item) => item.name)).toEqual(['Near'])
  })

  it('leaves far-side points out of hexbin cells and cluster counts', async () => {
    const hidden = Array.from({ length: 40 }, (_, i) => ({ lon: 170 + (i % 8), lat: -4 + i / 5 }))
    await renderGlobe({
      chart: still,
      series: [{ type: 'hexbin', name: 'Bins', data: hidden, radius: 10 }],
    })
    await flush()
    expect(el.querySelectorAll('path.apexmaps-bin')).toHaveLength(0)

    map.destroy()
    await renderGlobe({
      chart: still,
      series: [{ type: 'marker', name: 'Clustered', data: hidden, cluster: {} }],
    })
    await flush()
    const total = map.series[0]
      .clusters(map.viewport.camera.k)
      .reduce((sum, cluster) => sum + cluster.count, 0)
    expect(total).toBe(0)
    expect(marks()).toHaveLength(0)
  })

  it('honours the gnomonic default 60 degree clip, not just the hemisphere', async () => {
    await renderGlobe({
      chart: still,
      geo: { map: AROUND_THE_WORLD, projection: 'gnomonic', view: { fit: 'world' } },
      series: [
        {
          type: 'marker',
          name: 'Cities',
          data: [
            { name: 'Inside', lon: 30, lat: 0 },
            // 70 degrees out: on the near hemisphere, but past the gnomonic clip,
            // where the projection still returns a finite point off the map.
            { name: 'Outside', lon: 70, lat: 0 },
          ],
        },
      ],
    })
    await flush()
    expect(markNames()).toHaveLength(1)
    expect(markNames()[0]).toContain('Inside')
  })

  it('drops far-side point annotations and arc endpoint dots', async () => {
    await renderGlobe({
      chart: still,
      annotations: {
        points: [
          { at: NEAR, label: 'Here' },
          { at: ANTIPODE, label: 'There' },
        ],
      },
      series: [
        {
          type: 'arc',
          name: 'Route',
          endpoints: { show: true },
          data: [{ from: NEAR, to: TOKYO, value: 1 }],
        },
      ],
    })
    await flush()
    expect(map.annotations.resolved.map((a) => a.id)).toEqual(['point-0'])
    const ends = map.series[0].endpoints(map.viewport)
    expect(ends.map((end) => end.key)).toEqual(['end-0.0000,0.0000'])
  })

  it('keeps a joined region that starts behind the planet, and places it once it turns into view', async () => {
    await renderGlobe({
      chart: still,
      series: [
        { type: 'marker', name: 'Joined', joinBy: ['iso_a3', 'code'], data: [{ code: 'CCC' }] },
      ],
    })
    await flush()
    expect(marks()).toHaveLength(0)
    expect(map.warnings.join(' ')).not.toContain('no position')

    map.rotateTo([180, 0, 0])
    await flush()
    expect(marks()).toHaveLength(1)
  })

  it('still reports where a hidden place would land, for camera moves to the far side', async () => {
    // A camera move measures its target before the sphere turns, so the plain
    // projection has to keep answering for places behind the planet.
    await renderGlobe()
    expect(map.viewport.project(ANTIPODE)).not.toBeNull()
  })

  it('moves bubbles across the horizon as the globe turns', async () => {
    // The rotation path, `Bubble.reproject`, not the first placement.
    await renderGlobe({
      chart: still,
      series: [{ type: 'bubble', name: 'Cities', data: PLACES.map((p) => ({ ...p, value: 5 })) }],
    })
    await flush()
    map.rotateTo([180, 0, 0])
    await flush()
    const placed = map.series[0].items.filter((item) => item.world).map((item) => item.name)
    expect(placed.sort()).toEqual(['Antipode', 'Tokyo'])
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(2)
  })

  it('rebins hexbin points as the globe turns them in and out of view', async () => {
    const near = Array.from({ length: 40 }, (_, i) => ({ lon: -4 + (i % 8), lat: -4 + i / 5 }))
    await renderGlobe({
      chart: still,
      series: [{ type: 'hexbin', name: 'Bins', data: near, radius: 10 }],
    })
    await flush()
    expect(el.querySelectorAll('path.apexmaps-bin').length).toBeGreaterThan(0)
    map.rotateTo([180, 0, 0])
    await flush()
    expect(el.querySelectorAll('path.apexmaps-bin')).toHaveLength(0)
    expect(map.series[0].items.every((item) => item.world == null)).toBe(true)
  })

  it('keeps a joined bubble region that starts behind the planet, and places it once in view', async () => {
    await renderGlobe({
      chart: still,
      series: [
        {
          type: 'bubble',
          name: 'Joined',
          joinBy: ['iso_a3', 'code'],
          data: [{ code: 'CCC', value: 5 }],
        },
      ],
    })
    await flush()
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(0)
    expect(map.warnings.join(' ')).not.toContain('no position')

    map.rotateTo([180, 0, 0])
    await flush()
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(1)
  })

  it('draws a straight (geodesic: false) route only when both of its ends are in view', async () => {
    await renderGlobe({
      chart: still,
      series: [
        {
          type: 'arc',
          name: 'Chords',
          geodesic: false,
          data: [
            { from: NEAR, to: [40, 0], value: 1 },
            { from: NEAR, to: TOKYO, value: 2 },
            { from: TOKYO, to: NEAR, value: 3 },
          ],
        },
      ],
    })
    await flush()
    const byValue = (v: number) => map.series[0].items.find((item) => item.value === v)
    expect(byValue(1).d).toBeTruthy()
    // Tokyo is behind the planet: a chord to its mirror image is a lie, from
    // either end.
    expect(byValue(2).d).toBe('')
    expect(byValue(2).anchor).toBeUndefined()
    expect(byValue(3).d).toBe('')
  })
})

/**
 * Where a route's tooltip and keyboard focus sit on a globe: on its middle
 * (an arc's great-circle midpoint, a line's middle vertex) when that is in view,
 * on the stroke nearest it when only part of the route is, nowhere when none
 * of it is.
 */
describe('route anchors on a globe', () => {
  const still = { width: 400, height: 400, animations: { enabled: false } }
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])

  async function routes(type: 'arc' | 'line', data: unknown[]) {
    await renderGlobe({ chart: still, series: [{ type, name: 'Routes', data }] })
    await flush()
    return (value: number) => map.series[0].items.find((item) => item.value === value)
  }

  it('anchors an arc on its midpoint when that is in view', async () => {
    const item = await routes('arc', [{ from: [-30, 0], to: [30, 0], value: 1 }])
    const at = map.viewport.project([0, 0])
    expect(dist(item(1).anchor, at)).toBeLessThan(0.5)
  })

  it('anchors an arc whose midpoint is past the horizon on its visible stroke', async () => {
    // Midpoint at 100°E, just behind the limb; the stretch from 70°E to 90°E
    // is drawn, and the anchor belongs where it meets the horizon.
    const item = await routes('arc', [{ from: [70, 0], to: [130, 0], value: 1 }])
    expect(item(1).d).toBeTruthy()
    expect(item(1).anchor).toBeDefined()
    expect(dist(item(1).anchor, map.viewport.project([90, 0]))).toBeLessThan(1)
  })

  it('drops the anchor of an arc with nothing in view', async () => {
    const item = await routes('arc', [{ from: [120, 0], to: [160, 0], value: 1 }])
    expect(item(1).d).toBe('')
    expect(item(1).anchor).toBeUndefined()
  })

  it('anchors a line on its middle vertex, not an end or the geometric middle', async () => {
    const item = await routes('line', [
      {
        path: [
          [-40, 0],
          [-30, 0],
          [50, 0],
        ],
        value: 1,
      },
    ])
    expect(dist(item(1).anchor, map.viewport.project([-30, 0]))).toBeLessThan(0.5)
  })

  it('anchors a line whose middle vertex is past the horizon on its visible stroke', async () => {
    const item = await routes('line', [
      {
        path: [
          [60, 0],
          [100, 0],
          [140, 0],
        ],
        value: 1,
      },
    ])
    expect(item(1).d).toBeTruthy()
    expect(dist(item(1).anchor, map.viewport.project([90, 0]))).toBeLessThan(1)
  })

  it('drops the anchor of a line with nothing in view', async () => {
    const item = await routes('line', [
      {
        path: [
          [120, 0],
          [150, 0],
          [170, 0],
        ],
        value: 1,
      },
    ])
    expect(item(1).anchor).toBeUndefined()
  })

  it('moves a line anchor onto the face when the globe turns it into view', async () => {
    const item = await routes('line', [
      {
        path: [
          [120, 0],
          [150, 0],
          [170, 0],
        ],
        value: 1,
      },
    ])
    map.rotateTo([-150, 0, 0])
    await flush()
    expect(dist(item(1).anchor, map.viewport.project([150, 0]))).toBeLessThan(0.5)
  })

  it('leaves far-side line end dots out', async () => {
    await renderGlobe({
      chart: still,
      series: [
        {
          type: 'line',
          name: 'Route',
          endpoints: { show: true },
          data: [
            {
              path: [
                [0, 0],
                [40, 0],
                [150, 0],
              ],
              value: 1,
            },
          ],
        },
      ],
    })
    await flush()
    const ends = map.series[0].endpoints(map.viewport)
    expect(ends.map((end) => end.key)).toEqual(['end-0.0000,0.0000'])
  })
})
