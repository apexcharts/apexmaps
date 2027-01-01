// @vitest-environment jsdom
/**
 * Bubble and arc series.
 *
 * The assertions that matter here are the ones about honesty and correctness:
 * square-root area scaling, paint order, great-circle paths, and antimeridian
 * handling. Those are the four things that separate a credible connection map from
 * a decorative one.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ApexMaps from '../src/ApexMaps'
import { SizeScale } from '../src/scales/SizeScale'
import { greatCircle, angularDistance, bezierArc, segmentsFor } from '../src/geo/Geodesic'
import { setGeoSource, DEFAULT_GEO_SOURCE, _resetGeoLoads } from '../src/core/GeoCatalogue'

const WORLD = JSON.parse(
  readFileSync(resolve(process.cwd(), 'node_modules/world-atlas/countries-110m.json'), 'utf8'),
)

const TOKYO: [number, number] = [139.7, 35.7]
const NEW_YORK: [number, number] = [-74.0, 40.7]
const LOS_ANGELES: [number, number] = [-118.2, 34.1]
const LONDON: [number, number] = [-0.13, 51.5]
const SYDNEY: [number, number] = [151.2, -33.9]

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

async function render(options: Record<string, unknown>) {
  map = new ApexMaps(el, {
    chart: { width: 960, height: 500 },
    geo: { map: WORLD, projection: 'equalEarth' },
    debug: { enabled: false },
    ...options,
  } as any)
  await map.render()
  return map
}

describe('SizeScale', () => {
  it('scales area, not radius, by default', () => {
    const scale = new SizeScale([0, 100], { range: [0, 20] })
    const r100 = scale.radius(100)!
    const r25 = scale.radius(25)!
    // Four times the value must be twice the radius, which is four times the area.
    // Linear radius scaling would make it four times the radius, i.e. sixteen
    // times the ink for four times the quantity.
    expect(r100 / r25).toBeCloseTo(2, 5)
  })

  it('scales radius linearly when explicitly asked', () => {
    const scale = new SizeScale([0, 100], { range: [0, 20], scale: 'linear' })
    expect(scale.radius(50)! / scale.radius(100)!).toBeCloseTo(0.5, 5)
  })

  it('anchors the domain at zero so the smallest place is not implied to be empty', () => {
    const scale = new SizeScale([50, 100])
    expect(scale.domain[0]).toBe(0)
  })

  it('returns null rather than a minimum radius for missing values', () => {
    const scale = new SizeScale([1, 2, 3])
    expect(scale.radius(null)).toBeNull()
    expect(scale.radius(undefined)).toBeNull()
    expect(scale.radius('abc')).toBeNull()
  })

  it('produces round, decreasing reference values for the legend', () => {
    const entries = new SizeScale([0, 8_432_000]).legendEntries()
    expect(entries.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i].value).toBeLessThan(entries[i - 1].value)
      expect(entries[i].radius).toBeLessThan(entries[i - 1].radius)
    }
    // Round numbers: a legend of 8,432,000 / 4,216,000 is unreadable.
    expect(entries[0].value % 100000).toBe(0)
  })

  it('warns when a log scale is given a domain touching zero', () => {
    expect(new SizeScale([0, 100], { scale: 'log' }).warnings.join(' ')).toContain(
      'positive domain',
    )
  })
})

describe('Geodesic', () => {
  it('measures angular distance', () => {
    // Tokyo to New York is roughly 100 degrees of arc.
    expect(angularDistance(TOKYO, NEW_YORK)).toBeGreaterThan(90)
    expect(angularDistance(TOKYO, NEW_YORK)).toBeLessThan(110)
    expect(angularDistance(TOKYO, TOKYO)).toBeCloseTo(0, 9)
  })

  it('arcs poleward rather than following the parallel', () => {
    const points = greatCircle(TOKYO, NEW_YORK)
    const maxLat = Math.max(...points.map((p) => p[1]))
    // Both cities sit near 36-41N, but the great circle between them climbs into
    // the high Arctic. A straight line on a map would stay near 38N and be wrong.
    expect(maxLat).toBeGreaterThan(60)
  })

  it('includes both endpoints exactly', () => {
    const points = greatCircle(LONDON, SYDNEY)
    expect(points[0]).toEqual(LONDON)
    expect(points[points.length - 1]).toEqual(SYDNEY)
  })

  it('samples longer arcs more densely', () => {
    expect(segmentsFor(120)).toBeGreaterThan(segmentsFor(5))
    expect(segmentsFor(0)).toBeGreaterThan(0)
  })

  it('handles coincident endpoints without producing NaN', () => {
    const points = greatCircle(TOKYO, TOKYO)
    expect(points).toHaveLength(2)
    for (const p of points) expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true)
  })

  it('bulges a bezier to one side and degenerates safely', () => {
    const curved = bezierArc([0, 0], [100, 0], 0.4)
    expect(curved).toContain('Q')
    expect(bezierArc([0, 0], [100, 0], 0)).toBe('M0,0L100,0')
    expect(bezierArc([5, 5], [5, 5], 0.5)).toBe('M5,5L5,5')
  })
})

describe('bubble series', () => {
  const CITIES = [
    { name: 'Tokyo', lon: 139.7, lat: 35.7, value: 37_400_000 },
    { name: 'Delhi', lon: 77.2, lat: 28.6, value: 28_500_000 },
    { name: 'Lagos', lon: 3.4, lat: 6.5, value: 13_900_000 },
    { name: 'Lima', lon: -77.0, lat: -12.0, value: 10_400_000 },
  ]

  it('renders one circle per datum in the symbol layer', async () => {
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    const circles = el.querySelectorAll('circle.apexmaps-bubble')
    expect(circles).toHaveLength(4)
    for (const c of circles) {
      expect(Number(c.getAttribute('r'))).toBeGreaterThan(0)
      expect(Number(c.getAttribute('cx'))).not.toBeNaN()
    }
  })

  /*
   * A colour-scaled bubble legend draws the same `<button aria-pressed>` swatches
   * a choropleth does, so it focuses and dims like a control. It was not one:
   * `toggleClass` returned false and the map never moved.
   */
  describe('legend classes switch bubbles off', () => {
    const scaled = {
      type: 'bubble' as const,
      name: 'Population',
      data: CITIES,
      colorScale: { classes: 2 },
    }
    const swatches = () => [
      ...el.querySelectorAll<HTMLButtonElement>('button.apexmaps-legend-item'),
    ]
    const drawn = () => el.querySelectorAll('circle.apexmaps-bubble').length

    it('hides the bubbles in a class, and puts them back', async () => {
      await render({ series: [scaled], legend: { show: true, style: 'classes' } })
      expect(swatches()).toHaveLength(2)
      expect(drawn()).toBe(4)

      swatches()[0].click()
      const after = drawn()
      expect(after).toBeLessThan(4)
      expect(after).toBeGreaterThan(0)
      expect(swatches()[0].getAttribute('aria-pressed')).toBe('false')

      swatches()[0].click()
      expect(drawn()).toBe(4)
    })

    it('offers no toggle on the size legend, because a size is not a class', async () => {
      await render({
        series: [{ type: 'bubble', name: 'Population', data: CITIES }],
        legend: { show: true },
      })
      // Nested reference circles are there, and none of them is a control: there
      // is no set of bubbles a reader could mean by clicking "37,400,000".
      expect(el.querySelectorAll('.apexmaps-legend-sizes').length).toBeGreaterThan(0)
      expect(swatches()).toHaveLength(0)
      expect(map.series[0].toggleClass(0)).toBe(false)
      expect(drawn()).toBe(4)
    })
  })

  it('still draws the basemap underneath, because bubbles in the void are not a map', async () => {
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    expect(el.querySelectorAll('path.apexmaps-feature').length).toBe(177)
  })

  it('paints largest first so small bubbles stay clickable', async () => {
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    const radii = [...el.querySelectorAll('circle.apexmaps-bubble')].map((c) =>
      Number(c.getAttribute('r')),
    )
    for (let i = 1; i < radii.length; i++) expect(radii[i]).toBeLessThanOrEqual(radii[i - 1])
  })

  it('keeps its radius constant when the camera zooms', async () => {
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    const before = el.querySelector('circle.apexmaps-bubble')!.getAttribute('r')
    map.camera.set({ k: 6 })
    const after = el.querySelector('circle.apexmaps-bubble')!.getAttribute('r')
    // Radius encodes a value, so it must not change with zoom, but position must.
    expect(after).toBe(before)
  })

  it('repositions symbols on a camera change', async () => {
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    const cx = () => el.querySelector('circle.apexmaps-bubble')!.getAttribute('cx')
    const before = cx()
    map.camera.panBy(60, 0)
    expect(cx()).not.toBe(before)
  })

  it('places bubbles at feature centroids when the data has no coordinates', async () => {
    await render({
      series: [
        {
          type: 'bubble',
          name: 'Score',
          joinBy: 'name',
          data: [
            { name: 'Brazil', value: 100 },
            { name: 'Japan', value: 60 },
          ],
        },
      ],
    })
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(2)
    expect(map.series[0].join.matched).toBe(2)
  })

  /*
   * The centroid of a whole MultiPolygon is not a place in the region: French
   * Guiana pulls France's to northern Spain, and Norway's and Japan's islands
   * pull theirs out to sea. A joined mark belongs on the region's largest part,
   * as its label does, so the two agree.
   */
  it('places joined marks on the main body of a multipart region', async () => {
    const MAINLAND: Record<string, [[number, number], [number, number]]> = {
      France: [
        [-5, 42],
        [9, 51],
      ],
      Norway: [
        [4, 57],
        [31, 71],
      ],
      Japan: [
        [129, 30],
        [146, 46],
      ],
    }
    const rows = Object.keys(MAINLAND).map((name) => ({ name, value: 1 }))
    await render({
      series: [
        { type: 'bubble', name: 'Bubbles', joinBy: 'name', data: rows },
        { type: 'marker', name: 'Markers', joinBy: 'name', data: rows },
        {
          type: 'arc',
          name: 'Routes',
          joinBy: 'name',
          data: [{ from: 'Brazil', to: 'France', value: 1 }],
        },
      ],
    })
    const inside = (name: string, [lon, lat]: [number, number]) => {
      const [[w, s], [e, n]] = MAINLAND[name]
      return lon >= w && lon <= e && lat >= s && lat <= n
    }
    for (const series of [map.series[0], map.series[1]]) {
      expect(series.items).toHaveLength(3)
      for (const item of series.items) {
        expect(inside(item.name, item.lonLat), `${series.config.name} ${item.name}`).toBe(true)
      }
    }
    expect(inside('France', map.series[2].items[0].to)).toBe(true)
  })

  it('reports data it cannot place', async () => {
    await render({
      series: [
        {
          type: 'bubble',
          name: 'Score',
          joinBy: 'name',
          data: [{ name: 'Atlantis', value: 5 }],
        },
      ],
    })
    expect(map.warnings.join(' ')).toContain('no position')
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(0)
  })

  it('emits markClick and includes the datum', async () => {
    const onClick = vi.fn()
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    map.on('markClick', onClick)

    el.querySelector('circle.apexmaps-bubble')!.dispatchEvent(
      new window.MouseEvent('click', { bubbles: true }),
    )
    expect(onClick).toHaveBeenCalledOnce()
    expect(onClick.mock.calls[0][0].name).toBe('Tokyo')
    expect(onClick.mock.calls[0][0].value).toBe(37_400_000)
  })

  it('shows a tooltip on hover', async () => {
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    el.querySelector('circle.apexmaps-bubble')!.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true }),
    )
    const tooltip = el.querySelector('.apexmaps-tooltip') as HTMLElement
    expect(tooltip.style.display).toBe('block')
    expect(tooltip.textContent).toContain('Tokyo')
  })

  it('renders a nested-circle size legend', async () => {
    await render({
      series: [{ type: 'bubble', name: 'Population', data: CITIES }],
    })
    const legend = el.querySelector('svg.apexmaps-legend-sizes')
    expect(legend).toBeTruthy()
    expect(legend!.querySelectorAll('circle').length).toBeGreaterThanOrEqual(2)
    expect(legend!.getAttribute('aria-label')).toContain('Circle sizes')
  })

  it('supports colouring by a second variable', async () => {
    await render({
      series: [
        {
          type: 'bubble',
          name: 'Population',
          data: CITIES.map((c, i) => ({ ...c, growth: i * 10 })),
          colorField: 'growth',
          colorScale: { type: 'quantile', classes: 4, palette: 'reds' },
        },
      ],
    })
    const fills = new Set(
      [...el.querySelectorAll('circle.apexmaps-bubble')].map((c) => c.getAttribute('fill')),
    )
    expect(fills.size).toBeGreaterThan(1)
  })

  it('advises when the value range makes small bubbles invisible', async () => {
    await render({
      series: [
        {
          type: 'bubble',
          name: 'Skewed',
          data: [
            { name: 'a', lon: 0, lat: 0, value: 1 },
            { name: 'b', lon: 10, lat: 10, value: 5_000_000 },
          ],
        },
      ],
    })
    expect(map.series[0].advise().join(' ')).toMatch(/span .*x/)
  })

  it('advises against negative values, which radius cannot encode', async () => {
    await render({
      series: [
        {
          type: 'bubble',
          name: 'Net',
          data: [
            { name: 'a', lon: 0, lat: 0, value: -5 },
            { name: 'b', lon: 10, lat: 10, value: 5 },
          ],
        },
      ],
    })
    expect(map.series[0].advise().join(' ')).toContain('negatives')
  })
})

/** The points of a path's `d`, which for an arc is only ever moves and lines. */
function polyline(d: string): [number, number][] {
  return [...d.matchAll(/[ML]([-\d.e]+),([-\d.e]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
}

/**
 * The furthest any point of one polyline sits from the other, in world units.
 *
 * Point-to-segment rather than point-to-point: two paths along the same curve
 * sampled at different densities have no shared vertices, and comparing vertices
 * would report a difference where there is none.
 */
function maxDeviation(a: [number, number][], b: [number, number][]): number {
  let worst = 0
  for (const p of a) {
    let best = Infinity
    for (let i = 1; i < b.length; i++) best = Math.min(best, toSegment(p, b[i - 1], b[i]))
    worst = Math.max(worst, best)
  }
  return worst
}

function toSegment(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  if (!len2) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

describe('arc series', () => {
  const ROUTES = [
    { name: 'NRT-JFK', from: TOKYO, to: NEW_YORK, value: 900 },
    { name: 'LHR-SYD', from: LONDON, to: SYDNEY, value: 400 },
    { name: 'NRT-LAX', from: TOKYO, to: LOS_ANGELES, value: 650 },
  ]

  it('renders one path per route', async () => {
    await render({ series: [{ type: 'arc', name: 'Routes', data: ROUTES }] })
    const arcs = el.querySelectorAll('path.apexmaps-arc')
    expect(arcs).toHaveLength(3)
    for (const a of arcs) {
      const d = a.getAttribute('d')!
      expect(d.length).toBeGreaterThan(20)
      expect(d).not.toContain('NaN')
    }
  })

  it('draws a great circle rather than a straight line by default', async () => {
    await render({
      series: [{ type: 'arc', name: 'Routes', data: [ROUTES[0]] }],
    })
    const geodesic = el.querySelector('path.apexmaps-arc')!.getAttribute('d')!

    await map.updateOptions({
      series: [{ type: 'arc', name: 'Routes', geodesic: false, data: [ROUTES[0]] }],
    })
    const straight = el.querySelector('path.apexmaps-arc')!.getAttribute('d')!

    // A straight chord is one move and one line; a sampled great circle is a long
    // polyline that bends far north of it.
    expect(straight.length).toBeLessThan(geodesic.length)
    expect(geodesic.split('L').length).toBeGreaterThan(10)

    /*
     * And the two are actually in different places, which the counts above do not
     * say and which this test used to pass without. Handing d3-geo a two-point
     * LineString does not draw a straight line: it resamples the segment along the
     * great circle between its ends, so `geodesic: false` came back as the geodesic
     * to within the resampling tolerance, under a pixel, in every projection. The
     * vertex counts still differed, so the assertions above were satisfied by a map
     * on which the option did nothing at all.
     */
    // Measured from the great circle towards the chord. The other direction is
    // zero whatever happens, because the two paths share their endpoints and the
    // chord has nothing else in it.
    expect(maxDeviation(polyline(geodesic), polyline(straight))).toBeGreaterThan(20)
  })

  it('splits an antimeridian crossing instead of streaking across the map', async () => {
    await render({
      series: [{ type: 'arc', name: 'Routes', data: [ROUTES[2]] }],
    })
    const d = el.querySelector('path.apexmaps-arc')!.getAttribute('d')!
    // d3-geo cuts the arc at the map edge, so the path contains two subpaths.
    expect((d.match(/M/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  /*
   * The legend draws a colour-scaled arc series as `<button aria-pressed>`
   * swatches, so it looks and focuses like a control. Before this it was not one:
   * `toggleClass` returned false, and the only redraw a toggle triggered visited
   * feature series, so the swatch dimmed itself and every route stayed put.
   */
  describe('legend classes switch routes off', () => {
    const scaled = {
      type: 'arc' as const,
      name: 'Distance',
      data: ROUTES,
      colorScale: { classes: 3 },
      endpoints: { show: true },
    }
    const swatches = () => [
      ...el.querySelectorAll<HTMLButtonElement>('button.apexmaps-legend-item'),
    ]
    const drawn = () => el.querySelectorAll('path.apexmaps-arc').length

    it('hides the routes in a class, and puts them back', async () => {
      await render({ series: [scaled], legend: { show: true, style: 'classes' } })
      expect(swatches()).toHaveLength(3)
      expect(drawn()).toBe(3)

      swatches()[0].click()
      expect(drawn()).toBe(2)
      expect(swatches()[0].getAttribute('aria-pressed')).toBe('false')

      swatches()[0].click()
      expect(drawn()).toBe(3)
      expect(swatches()[0].getAttribute('aria-pressed')).toBe('true')
    })

    it('takes the hidden routes’ endpoint dots with them', async () => {
      await render({ series: [scaled], legend: { show: true, style: 'classes' } })
      const before = map.series[0].endpoints(map.viewport).length
      swatches()[0].click()
      expect(map.series[0].endpoints(map.viewport).length).toBeLessThan(before)
    })

    it('leaves no beads travelling along a route that is gone', async () => {
      await render({
        series: [{ ...scaled, flow: true }],
        legend: { show: true, style: 'classes' },
      })
      expect(el.querySelectorAll('path.apexmaps-flow')).toHaveLength(3)
      swatches()[0].click()
      expect(el.querySelectorAll('path.apexmaps-flow')).toHaveLength(2)
    })

    it('has nothing to toggle without a colour scale', async () => {
      await render({ series: [{ type: 'arc', name: 'Routes', data: ROUTES }] })
      // No scale, so no swatches: the legend never offers a control that could not
      // do anything.
      expect(swatches()).toHaveLength(0)
      expect(map.series[0].toggleClass(0)).toBe(false)
      expect(drawn()).toBe(3)
    })
  })

  it('scales width by value', async () => {
    await render({ series: [{ type: 'arc', name: 'Routes', data: ROUTES }] })
    const widths = [...el.querySelectorAll('path.apexmaps-arc')].map((a) =>
      Number(a.getAttribute('stroke-width')),
    )
    expect(Math.max(...widths)).toBeGreaterThan(Math.min(...widths))
  })

  it('adds an invisible wider hit path so thin arcs are hoverable', async () => {
    await render({ series: [{ type: 'arc', name: 'Routes', data: ROUTES }] })
    const hits = el.querySelectorAll('path.apexmaps-arc-hit')
    expect(hits.length).toBe(3)
    for (const h of hits) {
      expect(Number(h.getAttribute('stroke-width'))).toBeGreaterThan(6)
      expect(h.getAttribute('stroke')).toBe('transparent')
    }
  })

  it('removes the hit path together with its arc', async () => {
    // A pruned arc whose hit companion survives is an invisible 8px-wide element
    // that still answers hover, and its stale item index resolves to a different
    // arc's data. The ghost is worse than the leak.
    await render({ series: [{ type: 'arc', name: 'Routes', data: ROUTES }] })
    expect(el.querySelectorAll('path.apexmaps-arc-hit')).toHaveLength(3)

    map.updateSeries([{ type: 'arc', name: 'Routes', data: [ROUTES[0]] }])

    expect(el.querySelectorAll('path.apexmaps-arc')).toHaveLength(1)
    expect(el.querySelectorAll('path.apexmaps-arc-hit')).toHaveLength(1)
  })

  it('resolves endpoints given as geometry keys', async () => {
    await render({
      series: [
        {
          type: 'arc',
          name: 'Trade',
          joinBy: 'name',
          data: [{ from: 'Brazil', to: 'Japan', value: 10 }],
        },
      ],
    })
    expect(el.querySelectorAll('path.apexmaps-arc')).toHaveLength(1)
    expect(map.series[0].items[0].fromLabel).toBe('Brazil')
  })

  it('reports endpoints it cannot resolve', async () => {
    await render({
      series: [
        {
          type: 'arc',
          name: 'Trade',
          data: [{ from: 'Nowhere', to: 'Japan', value: 1 }],
        },
      ],
    })
    expect(map.warnings.join(' ')).toContain('could not be resolved')
  })

  /*
   * `joinBy` was declared on the arc series and never read: endpoints only ever
   * matched the pack's own key. The test above did not notice, because world-atlas
   * is keyed by name, so `joinBy: 'name'` there agrees with the key it ignored. The
   * world/countries pack is keyed by ISO-3, which is what makes the option matter.
   */
  describe('joinBy on the world/countries pack', () => {
    beforeEach(() => {
      setGeoSource((file) =>
        Promise.resolve(JSON.parse(readFileSync(resolve(process.cwd(), 'geo', file), 'utf8'))),
      )
    })

    afterEach(() => {
      setGeoSource(DEFAULT_GEO_SOURCE)
      _resetGeoLoads()
    })

    const pack = { map: 'world/countries', projection: 'equalEarth' }
    const byCode = {
      type: 'arc' as const,
      name: 'By code',
      data: [{ from: 'BRA', to: 'FRA', value: 1 }],
    }

    it('resolves endpoints against the pack key when joinBy is absent', async () => {
      await render({ geo: pack, series: [byCode] })
      expect(map.series[0].items).toHaveLength(1)
      expect(map.series[0].items[0].toLabel).toBe('France')
    })

    it.each([
      ['a field name', 'name'],
      ['a [geo, data] pair', ['name', 'country']],
      ['a { geo } object', { geo: 'name' }],
    ])('resolves endpoints against the field named by %s', async (_label, joinBy) => {
      await render({
        geo: pack,
        series: [
          byCode,
          {
            type: 'arc',
            name: 'By name',
            joinBy,
            data: [{ from: 'Brazil', to: 'France', value: 1 }],
          },
        ],
      })
      expect(el.querySelectorAll('path.apexmaps-arc')).toHaveLength(2)
      const [code, name] = [map.series[0].items[0], map.series[1].items[0]]
      expect(name.to).toEqual(code.to)
      expect(name.from).toEqual(code.from)
      expect(map.warnings.join(' ')).not.toContain('could not be resolved')
    })

    it('lands a joined endpoint where a bubble with the same joinBy lands', async () => {
      await render({
        geo: pack,
        series: [
          {
            type: 'arc',
            name: 'Routes',
            joinBy: 'name',
            data: [{ from: 'Brazil', to: 'France', value: 1 }],
          },
          { type: 'bubble', name: 'Hubs', joinBy: 'name', data: [{ name: 'France', value: 1 }] },
        ],
      })
      expect(map.series[0].items[0].to).toEqual(map.series[1].items[0].lonLat)
    })

    it('replaces the pack key rather than adding to it', async () => {
      await render({ geo: pack, series: [{ ...byCode, joinBy: 'name' }] })
      expect(map.series[0].items).toHaveLength(0)
      expect(map.warnings.join(' ')).toContain('1 arc datum(s) had an endpoint')
    })

    it('still drops and reports an endpoint the joinBy field does not hold', async () => {
      await render({
        geo: pack,
        series: [
          {
            type: 'arc',
            name: 'Routes',
            joinBy: 'name',
            data: [
              { from: 'Brazil', to: 'France', value: 1 },
              { from: 'Brazil', to: 'Frnace', value: 2 },
            ],
          },
        ],
      })
      expect(el.querySelectorAll('path.apexmaps-arc')).toHaveLength(1)
      expect(map.series[0].items[0].toLabel).toBe('France')
      expect(map.warnings.join(' ')).toContain(
        '1 arc datum(s) had an endpoint that could not be resolved',
      )
    })
  })

  it('draws deduplicated endpoint dots when asked', async () => {
    await render({
      series: [
        {
          type: 'arc',
          name: 'Routes',
          data: ROUTES,
          endpoints: { show: true },
        },
      ],
    })
    // Five distinct airports across three routes that share Tokyo.
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(5)
  })

  it('warns that curvature is decorative rather than geographic', async () => {
    await render({
      series: [{ type: 'arc', name: 'Routes', curvature: 0.4, data: ROUTES }],
    })
    expect(map.warnings.join(' ')).toContain('decorative')
  })

  it('emits markClick with the route datum', async () => {
    const onClick = vi.fn()
    await render({ series: [{ type: 'arc', name: 'Routes', data: ROUTES }] })
    map.on('markClick', onClick)

    el.querySelector('path.apexmaps-arc')!.dispatchEvent(
      new window.MouseEvent('click', { bubbles: true }),
    )
    expect(onClick).toHaveBeenCalledOnce()
    expect(onClick.mock.calls[0][0].seriesName).toBe('Routes')
  })

  it('rebuilds arc geometry on a projection change', async () => {
    await render({ series: [{ type: 'arc', name: 'Routes', data: ROUTES }] })
    const before = el.querySelector('path.apexmaps-arc')!.getAttribute('d')
    await map.updateOptions({ geo: { projection: 'orthographic' } })
    const after = el.querySelector('path.apexmaps-arc')!.getAttribute('d')
    expect(after).not.toBe(before)
  })

  it('advises when an arc count will read as a hairball', async () => {
    const many = Array.from({ length: 500 }, (_, i) => ({
      from: [(i % 180) - 90, 10] as [number, number],
      to: [((i * 7) % 180) - 90, -10] as [number, number],
      value: i,
    }))
    await render({ series: [{ type: 'arc', name: 'Flows', data: many }] })
    expect(map.series[0].advise().join(' ')).toContain('hairball')
  })
})

describe('combined series', () => {
  it('renders a choropleth, bubbles and arcs together in the right layers', async () => {
    await render({
      series: [
        {
          type: 'choropleth',
          name: 'Score',
          joinBy: 'name',
          data: [
            { name: 'Brazil', value: 10 },
            { name: 'Japan', value: 20 },
          ],
        },
        {
          type: 'bubble',
          name: 'Cities',
          data: [{ name: 'Tokyo', lon: 139.7, lat: 35.7, value: 37 }],
        },
        {
          type: 'arc',
          name: 'Routes',
          data: [{ from: TOKYO, to: NEW_YORK, value: 5 }],
        },
      ],
    })

    expect(el.querySelectorAll('path.apexmaps-feature')).toHaveLength(177)
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(1)
    expect(el.querySelectorAll('path.apexmaps-arc')).toHaveLength(1)

    // Arcs share the world group with features so they scale; bubbles do not.
    expect(el.querySelector('g.apexmaps-layer-marks path.apexmaps-arc')).toBeTruthy()
    expect(el.querySelector('g.apexmaps-layer-symbols circle.apexmaps-bubble')).toBeTruthy()

    // No basemap pseudo-series when a real feature series exists.
    expect(el.querySelectorAll('g.apexmaps-series').length).toBe(2)
  })

  it('gives each series its own legend section', async () => {
    await render({
      series: [
        {
          type: 'choropleth',
          name: 'Score',
          joinBy: 'name',
          data: [{ name: 'Brazil', value: 10 }],
        },
        {
          type: 'bubble',
          name: 'Cities',
          data: [{ name: 'Tokyo', lon: 139.7, lat: 35.7, value: 37 }],
        },
      ],
    })
    const sections = el.querySelectorAll('.apexmaps-legend-section')
    expect(sections.length).toBe(2)
    expect(el.textContent).toContain('Score')
    expect(el.textContent).toContain('Cities')
  })

  it('removes marks when a series is dropped', async () => {
    await render({
      series: [
        {
          type: 'bubble',
          name: 'Cities',
          data: [{ name: 'Tokyo', lon: 139.7, lat: 35.7, value: 37 }],
        },
        {
          type: 'arc',
          name: 'Routes',
          data: [{ from: TOKYO, to: NEW_YORK, value: 5 }],
        },
      ],
    })
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(1)

    await map.updateOptions({
      series: [
        {
          type: 'arc',
          name: 'Routes',
          data: [{ from: TOKYO, to: NEW_YORK, value: 5 }],
        },
      ],
    })
    expect(el.querySelectorAll('circle.apexmaps-bubble')).toHaveLength(0)
    expect(el.querySelectorAll('path.apexmaps-arc')).toHaveLength(1)
  })

  it('serialises a multi-series spec', async () => {
    await render({
      series: [
        {
          type: 'bubble',
          name: 'Cities',
          data: [{ name: 'Tokyo', lon: 139.7, lat: 35.7, value: 37 }],
        },
        {
          type: 'arc',
          name: 'Routes',
          data: [{ from: TOKYO, to: NEW_YORK, value: 5 }],
        },
      ],
    })
    const spec = map.toSpec()
    expect(spec.series).toHaveLength(2)
    expect(spec.series[0].type).toBe('bubble')
    expect(spec.series[1].type).toBe('arc')
    expect(() => JSON.stringify(spec)).not.toThrow()
  })
})

describe('line series', () => {
  // London to Singapore by sea, through Gibraltar, Suez and Malacca: a route
  // that only makes sense as the vertex sequence it is, which is the series'
  // whole reason to exist.
  const SEA_ROUTE: [number, number][] = [
    [-0.1, 51.5], // London
    [-5.6, 36.0], // Gibraltar
    [32.3, 31.3], // Port Said
    [43.5, 12.6], // Bab-el-Mandeb
    [80.3, 6.0], // south of Sri Lanka
    [103.8, 1.3], // Singapore
  ]

  const ROUTES = [
    { name: 'Sea route', path: SEA_ROUTE, value: 100 },
    {
      name: 'Short hop',
      path: [
        [-0.1, 51.5],
        [2.35, 48.85],
      ],
      value: 10,
    },
  ]

  it('renders one path per route, drawn through every vertex', async () => {
    await render({ series: [{ type: 'line', name: 'Routes', data: ROUTES }] })
    const lines = el.querySelectorAll('path.apexmaps-line')
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      const d = line.getAttribute('d')!
      expect(d.length).toBeGreaterThan(10)
      expect(d).not.toContain('NaN')
    }
    // The six-vertex route is a much longer path than the two-vertex hop.
    const [a, b] = [...lines].map((l) => l.getAttribute('d')!.length)
    expect(Math.max(a, b)).toBeGreaterThan(Math.min(a, b) * 2)
  })

  it('splits an antimeridian crossing instead of streaking across the map', async () => {
    await render({
      series: [
        {
          type: 'line',
          name: 'Pacific',
          data: [
            {
              name: 'Tokyo to LA',
              path: [TOKYO, [170, 40], [-150, 38], LOS_ANGELES],
            },
          ],
        },
      ],
    })
    const d = el.querySelector('path.apexmaps-line')!.getAttribute('d')!
    expect((d.match(/M/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('accepts `coordinates` as a synonym for `path`', async () => {
    await render({
      series: [{ type: 'line', data: [{ name: 'geojson habit', coordinates: SEA_ROUTE }] }],
    })
    expect(el.querySelectorAll('path.apexmaps-line')).toHaveLength(1)
  })

  it('drops rows without two usable vertices, and says so', async () => {
    await render({
      series: [
        {
          type: 'line',
          data: [
            { name: 'ok', path: SEA_ROUTE },
            { name: 'one vertex', path: [[0, 0]] },
            { name: 'no path at all' },
            {
              name: 'garbage',
              path: [
                [NaN, 1],
                [1, NaN],
              ],
            },
          ],
        },
      ],
    })
    expect(el.querySelectorAll('path.apexmaps-line')).toHaveLength(1)
    expect(map.series[0].warnings.join(' ')).toMatch(/3 line datum/)
  })

  it('scales width by value', async () => {
    await render({ series: [{ type: 'line', name: 'Routes', data: ROUTES }] })
    const widths = [...el.querySelectorAll('path.apexmaps-line')].map((l) =>
      Number(l.getAttribute('stroke-width')),
    )
    expect(Math.max(...widths)).toBeGreaterThan(Math.min(...widths))
  })

  it('adds hit companions under the line class, and prunes them with their route', async () => {
    await render({ series: [{ type: 'line', name: 'Routes', data: ROUTES }] })
    expect(el.querySelectorAll('path.apexmaps-line-hit')).toHaveLength(2)

    map.updateSeries([{ type: 'line', name: 'Routes', data: [ROUTES[0]] }])

    expect(el.querySelectorAll('path.apexmaps-line')).toHaveLength(1)
    expect(el.querySelectorAll('path.apexmaps-line-hit')).toHaveLength(1)
  })

  it('a per-route color overrides the series color', async () => {
    await render({
      series: [
        {
          type: 'line',
          color: '#112233',
          data: [
            { name: 'default', path: SEA_ROUTE },
            { name: 'override', path: ROUTES[1].path, color: '#aabbcc' },
          ],
        },
      ],
    })
    const strokes = [...el.querySelectorAll('path.apexmaps-line')].map((l) =>
      l.getAttribute('stroke'),
    )
    expect(strokes).toContain('#112233')
    expect(strokes).toContain('#aabbcc')
  })

  it('rebuilds route geometry on a projection change', async () => {
    await render({ series: [{ type: 'line', name: 'Routes', data: [ROUTES[0]] }] })
    const before = el.querySelector('path.apexmaps-line')!.getAttribute('d')!

    await map.updateOptions({ geo: { projection: 'orthographic' } }, { redrawGeometry: true })

    const after = el.querySelector('path.apexmaps-line')!.getAttribute('d')!
    expect(after).not.toBe(before)
    expect(after).not.toContain('NaN')
  })

  it('deduplicates endpoint dots at a shared terminus', async () => {
    await render({
      series: [
        {
          type: 'line',
          endpoints: { show: true },
          data: [
            { name: 'a', path: ROUTES[1].path }, // London -> Paris
            {
              name: 'b',
              path: [
                [-0.1, 51.5], // London again
                [4.35, 50.85], // Brussels
              ],
            },
          ],
        },
      ],
    })
    // Two routes, four termini, one shared: three dots.
    expect(el.querySelectorAll('.apexmaps-layer-symbols circle')).toHaveLength(3)
  })

  it('describes a route for the tooltip and the data table', async () => {
    await render({ series: [{ type: 'line', data: ROUTES }] })
    const series = map.series[0]
    const described = series.items.map((item: unknown) => series.describe(item))
    expect(described).toContain('Sea route, 100')
  })
})
