// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import ApexMaps from '../src/ApexMaps'
import { resolveSize } from '../src/utils/dom'

/**
 * `chart.width` and `chart.height` in CSS units.
 *
 * The docs say a string size is CSS, and only `%` and `px` were ever read as
 * such: every other string went through `parseFloat`, which keeps the leading
 * number and drops the unit, so `'50vh'` drew a plot 50px tall and `'20rem'` one
 * 20px tall, and `calc()` fell back to the default without a word.
 */

const SQUARES = {
  type: 'FeatureCollection',
  features: [square('A', -40), square('B', -10)],
}

function square(name: string, lon: number) {
  return {
    type: 'Feature',
    properties: { name },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon, 0],
          [lon, 20],
          [lon + 20, 20],
          [lon + 20, 0],
          [lon, 0],
        ],
      ],
    },
  }
}

describe('resolveSize', () => {
  it('reads numbers, pixel strings and percentages without a layout', () => {
    expect(resolveSize(300, 0, 400)).toBe(300)
    expect(resolveSize('300', 0, 400)).toBe(300)
    expect(resolveSize('300px', 0, 400)).toBe(300)
    expect(resolveSize(' 12.5px ', 0, 400)).toBe(12.5)
    expect(resolveSize('50%', 800, 400)).toBe(400)
    expect(resolveSize('50%', 0, 123)).toBe(123)
  })

  it('never reads another unit as pixels', () => {
    // No measure to lay them out with: the fallback, not the leading number.
    expect(resolveSize('50vh', 0, 400)).toBe(400)
    expect(resolveSize('20rem', 0, 400)).toBe(400)
    expect(resolveSize('calc(100vh - 100px)', 0, 400)).toBe(400)
  })

  it('hands any other unit to the measure it is given', () => {
    const measure = vi.fn(() => 320)
    expect(resolveSize('20rem', 600, 400, measure)).toBe(320)
    expect(measure).toHaveBeenCalledWith('20rem')

    // NaN is the browser rejecting the value, and 0 a container with no box yet.
    expect(resolveSize('banana', 600, 400, () => Number.NaN)).toBe(400)
    expect(resolveSize('50vh', 600, 400, () => 0)).toBe(400)

    // The pixel forms stay off the DOM path altogether.
    resolveSize('300px', 600, 400, measure)
    resolveSize('50%', 600, 400, measure)
    expect(measure).toHaveBeenCalledTimes(1)
  })
})

describe('chart size in CSS units', () => {
  let el: HTMLDivElement
  let map: ApexMaps | null = null

  /**
   * What a 1000x800 window with a 16px root font would lay the probe out at.
   * jsdom has no layout, so the probe is answered from the value it was given:
   * which is the point, since the value reaching the probe intact is what was
   * broken.
   */
  const LAID_OUT: Record<string, number> = {
    '50vh': 400,
    '20rem': 320,
    'calc(100vh - 100px)': 700,
    '50vw': 500,
  }

  beforeEach(() => {
    el = document.createElement('div')
    document.body.appendChild(el)
    el.getBoundingClientRect = () =>
      ({ width: 600, height: 0, top: 0, left: 0, right: 600, bottom: 0 }) as DOMRect
    const real = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const width = LAID_OUT[this.style.width] ?? 0
      const height = LAID_OUT[this.style.height] ?? 0
      if (!width && !height) return real.call(this)
      return { width, height, top: 0, left: 0, right: width, bottom: height } as DOMRect
    })
  })

  afterEach(() => {
    map?.destroy()
    map = null
    el.remove()
    vi.restoreAllMocks()
  })

  async function render(chart: Record<string, unknown>, debug = false) {
    map = new ApexMaps(el, {
      chart: { animations: { enabled: false }, ...chart },
      geo: { map: SQUARES, projection: 'mercator' },
      debug: { enabled: debug },
      series: [{ name: 'S', joinBy: 'name', data: [{ name: 'A', value: 1 }] }],
    } as never)
    await map.render()
    return el.querySelector('.apexmaps-plot') as HTMLElement
  }

  it.each([
    ['height', '50vh', '400px'],
    ['height', '20rem', '320px'],
    ['height', 'calc(100vh - 100px)', '700px'],
    ['width', '50vw', '500px'],
  ] as const)('sizes the plot %s from %s', async (axis, value, expected) => {
    const plot = await render({ [axis]: value })
    expect(plot.style[axis]).toBe(expected)
    expect(map!.viewport[axis]).toBe(parseInt(expected))
    // The probe it was measured with is gone again.
    expect(el.querySelectorAll('.apexmaps-plot ~ div[style*="hidden"]').length).toBe(0)
  })

  it('still reads pixels and percentages as it always did', async () => {
    expect((await render({ width: '50%', height: '300px' })).style.width).toBe('300px')
    expect(el.querySelector<HTMLElement>('.apexmaps-plot')!.style.height).toBe('300px')
  })

  it('falls back to the default, and says so once, for a size that is not CSS', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const plot = await render({ height: 'banana' }, true)
    expect(plot.style.height).toBe('400px')
    const said = warn.mock.calls.filter(([m]) => String(m).includes('chart.height'))
    expect(said).toHaveLength(1)
    expect(String(said[0][0])).toContain('"banana"')

    await map!.updateOptions({ chart: { width: 500 } } as never)
    expect(warn.mock.calls.filter(([m]) => String(m).includes('chart.height'))).toHaveLength(1)
  })

  it('follows the window for a size in viewport units', async () => {
    vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
      setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
    vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
    try {
      const plot = await render({ height: '50vh' })
      expect(plot.style.height).toBe('400px')

      // The window grows taller and the container does not change at all, so
      // only the window can say the plot is out of date.
      LAID_OUT['50vh'] = 450
      window.dispatchEvent(new Event('resize'))
      await new Promise((r) => setTimeout(r, 10))
      expect(plot.style.height).toBe('450px')

      // And it stops listening when the map is gone.
      map!.destroy()
      map = null
      LAID_OUT['50vh'] = 500
      window.dispatchEvent(new Event('resize'))
      await new Promise((r) => setTimeout(r, 10))
      expect(plot.style.height).toBe('450px')
    } finally {
      LAID_OUT['50vh'] = 400
      vi.unstubAllGlobals()
    }
  })
})
