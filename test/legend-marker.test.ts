// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import ApexMaps from '../src/ApexMaps'
import { createScale } from '../src/scales/Scale'

/**
 * Four boxes, so a five-class quantile scale has something to spread across and
 * the marker has more than one band to land in.
 */
const BOXES = {
  type: 'FeatureCollection',
  features: [
    box('AAA', 'Alpha', -30),
    box('BBB', 'Beta', -10),
    box('CCC', 'Gamma', 10),
    box('DDD', 'Delta', 30),
  ],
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

let el: HTMLDivElement
let map: ApexMaps | null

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

async function render(options: Record<string, unknown> = {}) {
  map = new ApexMaps(el, {
    chart: { width: 400, height: 300, type: 'choropleth' },
    geo: { map: BOXES, projection: 'equirectangular' },
    debug: { enabled: false },
    legend: { style: 'gradient' },
    series: [
      {
        name: 'Score',
        joinBy: ['iso_a3', 'code'],
        data: [
          { code: 'AAA', value: 10 },
          { code: 'BBB', value: 40 },
          { code: 'CCC', value: 70 },
          { code: 'DDD', value: 100 },
        ],
      },
    ],
    ...options,
  } as never)
  await map.render()
  return map
}

/** jsdom does no layout, so the container's box has to be declared. */
function sizeContainer(width: number, height = 400) {
  el.getBoundingClientRect = () =>
    ({ width, height, top: 0, left: 0, right: width, bottom: height }) as DOMRect
}

/**
 * The real stylesheet, in the document. The bundle's own copy is empty under
 * Vitest, and the layout rules below are cascade facts: which class turns which
 * declaration on. jsdom matches selectors and cascades declarations even though
 * it lays nothing out, so `getComputedStyle` can answer for them.
 */
function withStylesheet(): () => void {
  const style = document.createElement('style')
  style.textContent = readFileSync(resolve(process.cwd(), 'src/ApexMaps.css'), 'utf8')
  document.head.appendChild(style)
  return () => style.remove()
}

const marker = () => el.querySelector('.apexmaps-legend-marker') as HTMLElement
const legendEl = () => el.querySelector('.apexmaps-legend') as HTMLElement
const plot = () => el.querySelector('.apexmaps-plot') as HTMLElement
const hover = (i: number, type = 'pointerover') =>
  el
    .querySelectorAll('path.apexmaps-feature')
    [i].dispatchEvent(new window.PointerEvent(type, { bubbles: true }))

describe('Scale.position', () => {
  it('places a continuous value where its colour is sampled', () => {
    const scale = createScale([0, 100], { type: 'linear', domain: [0, 100] })
    expect(scale.position(0)).toBe(0)
    expect(scale.position(50)).toBeCloseTo(0.5, 6)
    expect(scale.position(100)).toBe(1)
  })

  it('keeps a classed value inside the band that coloured it', () => {
    const scale = createScale([0, 25, 50, 75, 100], { type: 'quantile', classes: 4 })
    for (const value of [0, 25, 50, 75, 100]) {
      const p = scale.position(value)!
      const band = Math.min(3, Math.floor(p * 4))
      expect(band).toBe(scale.classIndex(value))
    }
  })

  it('has no position for missing data or an unknown category', () => {
    const scale = createScale([1, 2, 3])
    expect(scale.position(null)).toBeNull()
    expect(scale.position('nope')).toBeNull()
    const ordinal = createScale(['a', 'b'], { type: 'ordinal' })
    expect(ordinal.position('c')).toBeNull()
    expect(ordinal.position('b')).toBeCloseTo(0.75, 6)
  })

  it('clamps a value outside an explicit domain onto the bar', () => {
    const scale = createScale([0, 10], { type: 'linear', domain: [0, 10] })
    expect(scale.position(-5)).toBe(0)
    expect(scale.position(99)).toBe(1)
  })
})

describe('legend hover marker', () => {
  it('moves along the bar as the pointer crosses features', async () => {
    await render()
    expect(marker()).toBeTruthy()
    expect(marker().classList.contains('is-visible')).toBe(false)

    hover(0)
    expect(marker().classList.contains('is-visible')).toBe(true)
    const low = parseFloat(marker().style.left)

    hover(0, 'pointerout')
    hover(3)
    const high = parseFloat(marker().style.left)

    expect(high).toBeGreaterThan(low)
    expect(low).toBeGreaterThanOrEqual(0)
    expect(high).toBeLessThanOrEqual(100)
    expect(marker().textContent).toContain('100')
  })

  it('parks on pointerout', async () => {
    await render()
    hover(1)
    expect(marker().classList.contains('is-visible')).toBe(true)
    hover(1, 'pointerout')
    expect(marker().classList.contains('is-visible')).toBe(false)
    expect(marker().textContent).toBe('')
  })

  it('stays parked for a feature with no data', async () => {
    await render({
      series: [
        {
          name: 'Score',
          joinBy: ['iso_a3', 'code'],
          data: [
            { code: 'AAA', value: 10 },
            { code: 'BBB', value: 40 },
            { code: 'CCC', value: 70 },
          ],
        },
      ],
    })
    hover(3)
    expect(marker().classList.contains('is-visible')).toBe(false)
  })

  it('can be turned off, and its label turned off on its own', async () => {
    await render({ legend: { style: 'gradient', marker: false } })
    hover(0)
    expect(marker().classList.contains('is-visible')).toBe(false)

    map?.destroy()
    await render({ legend: { style: 'gradient', marker: { label: false } } })
    hover(0)
    expect(marker().classList.contains('is-visible')).toBe(true)
    expect(marker().textContent).toBe('')
  })

  it('gives a classed scale a banded bar and boundary ticks', async () => {
    await render()
    const bar = el.querySelector('.apexmaps-legend-gradient') as HTMLElement
    // Hard steps: every colour appears at both edges of its band.
    expect(bar.style.background).toMatch(/linear-gradient/)
    const ticks = el.querySelectorAll('.apexmaps-legend-tick')
    expect(ticks.length).toBeGreaterThan(0)
    for (const tick of ticks) {
      const left = parseFloat((tick as HTMLElement).style.left)
      expect(left).toBeGreaterThan(0)
      expect(left).toBeLessThan(100)
    }
  })

  /** Signed values, mostly negative, on a continuous scale: anchored at zero. */
  const signed = (scale: Record<string, unknown> = {}) => ({
    series: [
      {
        name: 'Change',
        joinBy: ['iso_a3', 'code'],
        scale: { type: 'linear', ...scale },
        data: [
          { code: 'AAA', value: -8 },
          { code: 'BBB', value: -5 },
          { code: 'CCC', value: -1 },
          { code: 'DDD', value: 2 },
        ],
      },
    ],
  })

  it('ticks zero on a continuous bar anchored there, where the colour turns', async () => {
    await render(signed())
    const zero = el.querySelector('.apexmaps-legend-zero') as HTMLElement
    expect(zero).not.toBeNull()
    expect(zero.textContent).toBe('0')
    // The domain is -8 to 2, so zero is 80% of the way along, the same place
    // the hover marker goes for a value of zero.
    expect(parseFloat(zero.style.left)).toBeCloseTo(80, 1)
    const ends = [...el.querySelectorAll('.apexmaps-legend-gradient-labels > span')]
      .filter((s) => !s.classList.contains('apexmaps-legend-zero'))
      .map((s) => s.textContent)
    expect(ends).toEqual(['-8', '2'])
  })

  it('formats the zero tick and the ends with the legend tick formatter', async () => {
    await render({
      ...signed(),
      legend: { style: 'gradient', tickFormatter: (v: number) => `${v}%` },
    })
    const labels = [...el.querySelectorAll('.apexmaps-legend-gradient-labels > span')]
    expect(labels.map((s) => s.textContent)).toEqual(['-8%', '2%', '0%'])
  })

  it('draws no zero tick on a bar that is not anchored at zero', async () => {
    // A named palette is taken as given, so its ramp spans the domain as is.
    await render(signed({ palette: 'rdbu' }))
    expect(el.querySelector('.apexmaps-legend-zero')).toBeNull()
    map?.destroy()
    // Nor on data of one sign.
    await render()
    expect(el.querySelector('.apexmaps-legend-zero')).toBeNull()
  })
})

describe('legend.position', () => {
  it('marks the root with the side the legend is on', async () => {
    for (const position of ['top', 'bottom', 'left', 'right'] as const) {
      await render({ legend: { style: 'gradient', position } })
      expect(el.classList.contains(`apexmaps--legend-${position}`)).toBe(true)
      expect(legendEl().classList.contains(`apexmaps-legend--${position}`)).toBe(true)
      // Exactly one side at a time, or two layout rules would fight.
      const sides = ['top', 'bottom', 'left', 'right'].filter((s) =>
        el.classList.contains(`apexmaps--legend-${s}`),
      )
      expect(sides).toEqual([position])
      map?.destroy()
      map = null
    }
  })

  it('claims no side when the legend is hidden', async () => {
    await render({ legend: { show: false, position: 'left' } })
    for (const side of ['top', 'bottom', 'left', 'right']) {
      expect(el.classList.contains(`apexmaps--legend-${side}`)).toBe(false)
    }
  })

  it('takes a side legend out of the width the plot is measured against', async () => {
    sizeContainer(800)
    await render({ chart: { width: '100%', height: 300 }, legend: { position: 'left' } })
    expect(plot().style.width).toBe('620px')

    map?.destroy()
    sizeContainer(800)
    await render({
      chart: { width: '100%', height: 300 },
      legend: { position: 'left', width: 240 },
    })
    expect(plot().style.width).toBe('560px')

    map?.destroy()
    sizeContainer(800)
    await render({ chart: { width: '100%', height: 300 }, legend: { position: 'bottom' } })
    expect(plot().style.width).toBe('800px')
  })

  /**
   * Reported against 1.1.1 (#3): at a container width ending in .5px or more the
   * plot was rounded up, plot plus legend overflowed the row by under a pixel,
   * and the row's `flex-wrap` moved the legend below the map.
   */
  it('never sizes the plot wider than the room beside a side legend', async () => {
    for (const width of [800, 800.4, 800.5, 800.9]) {
      sizeContainer(width, 300.5)
      await render({ chart: { width: '100%', height: '100%' }, legend: { position: 'right' } })
      expect(plot().style.width, `${width}px`).toBe('620px')
      expect(plot().style.height, `${width}px`).toBe('300px')
      map?.destroy()
      map = null
    }
  })

  /**
   * A percentage height is a share of the container, and the legend row is in
   * the container too. The plot used to take the whole height and the legend
   * went on top of it: past the bottom of a fixed-height card, or, while the
   * root wrapped its column, into a second column beside the map. jsdom lays
   * nothing out, so the legend is given the 48px a browser would give it.
   */
  it('leaves room for a top or bottom legend under a percentage height', async () => {
    const real = HTMLElement.prototype.getBoundingClientRect
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (!this.classList.contains('apexmaps-legend')) return real.call(this)
        return { width: 800, height: 48, top: 312, left: 0, right: 800, bottom: 360 } as DOMRect
      })
    try {
      for (const [position, height] of [
        ['bottom', '312px'],
        ['top', '312px'],
        ['right', '360px'],
      ]) {
        sizeContainer(800, 360)
        await render({ chart: { width: '100%', height: '100%' }, legend: { position } })
        expect(plot().style.height, position).toBe(height)
        expect(map!.viewport.height, position).toBe(parseInt(height))
        map?.destroy()
        map = null
      }

      // A pixel height is the plot's own, legend or not.
      sizeContainer(800, 360)
      await render({ chart: { width: '100%', height: 300 }, legend: { position: 'bottom' } })
      expect(plot().style.height).toBe('300px')
    } finally {
      spy.mockRestore()
    }
  })

  /**
   * Only a side legend shares a row with the plot, and only a row needs to wrap
   * (the breadcrumb takes a line of its own above both). A column that wrapped
   * turned a plot too tall for its container into a second column of legend
   * beside it, outside the container, rather than overflowing downward the
   * way any other block does.
   */
  it('wraps the root only while a legend is at the side', async () => {
    const unstyle = withStylesheet()
    try {
      await render({ chart: { width: '100%', height: 300 }, legend: { position: 'bottom' } })
      expect(getComputedStyle(el).flexWrap).toBe('nowrap')

      await map!.updateOptions({ legend: { position: 'top' } } as never)
      expect(getComputedStyle(el).flexWrap).toBe('nowrap')

      await map!.updateOptions({ legend: { position: 'right' } } as never)
      expect(getComputedStyle(el).flexWrap).toBe('wrap')
    } finally {
      unstyle()
    }
  })

  /**
   * A flex item's and a `1fr` grid track's minimum width is their content's,
   * and a fluid map's content is a plot sized in pixels from the last measure.
   * So the container could grow but never shrink again, and the map pushed its
   * siblings out of the layout. A percentage width is a share of the container
   * and cannot also set its minimum; a pixel width still does, as any fixed-size
   * content does.
   */
  it('lets a container holding a fluid-width map shrink as a flex or grid item', async () => {
    const unstyle = withStylesheet()
    try {
      await render({ chart: { width: '100%', height: 300 } })
      expect(getComputedStyle(el).minWidth).toBe('0px')

      await map!.updateOptions({ chart: { width: 400 } } as never)
      expect(getComputedStyle(el).minWidth).not.toBe('0px')

      await map!.updateOptions({ chart: { width: '80%' } } as never)
      expect(getComputedStyle(el).minWidth).toBe('0px')

      // Nothing of the map's is left on a container it has let go of.
      map!.destroy()
      expect(getComputedStyle(el).minWidth).not.toBe('0px')
    } finally {
      unstyle()
    }
  })

  it('relayouts when the container shrinks by part of a pixel', async () => {
    let notify = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    sizeContainer(801, 300)
    await render({ chart: { width: '100%', height: 300 }, legend: { position: 'right' } })
    expect(plot().style.width).toBe('621px')

    // Half a pixel narrower: a 621px plot no longer fits beside the legend.
    sizeContainer(800.5, 300)
    notify()
    await new Promise((r) => setTimeout(r, 10))
    expect(plot().style.width).toBe('620px')

    // A pixel wider is not worth a relayout: the plot still fits.
    sizeContainer(801.5, 300)
    notify()
    await new Promise((r) => setTimeout(r, 10))
    expect(plot().style.width).toBe('620px')
  })

  it('re-measures the plot when the legend moves after render', async () => {
    sizeContainer(800)
    await render({ chart: { width: '100%', height: 300 }, legend: { position: 'bottom' } })
    expect(plot().style.width).toBe('800px')

    await map!.updateOptions({ legend: { position: 'right' } } as never)
    expect(plot().style.width).toBe('620px')
    expect(el.classList.contains('apexmaps--legend-right')).toBe(true)

    await map!.updateOptions({ legend: { position: 'bottom' } } as never)
    expect(plot().style.width).toBe('800px')
  })

  /**
   * The legend is measured off the page, and until it redraws it is still the
   * shape of wherever it was last drawn: a side legend is a tall column, and
   * only after the draw is it the one row it becomes at the top or bottom. So
   * every path that moves, shows or hides a top or bottom row has to measure
   * again once that row is drawn, or a percentage-height plot is sized for a
   * legend that is no longer there. The mock gives the legend the height its
   * own markup would have in a browser: 300px while drawn as a side column,
   * 48px as a row.
   */
  describe('under a percentage height, once the legend row is drawn', () => {
    let spy: { mockRestore(): void }
    beforeEach(() => {
      const real = HTMLElement.prototype.getBoundingClientRect
      spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        if (!this.classList.contains('apexmaps-legend')) return real.call(this)
        const column =
          this.classList.contains('apexmaps-legend--left') ||
          this.classList.contains('apexmaps-legend--right')
        const height = column ? 300 : 48
        return {
          width: column ? 180 : 800,
          height,
          top: 0,
          left: 0,
          right: 0,
          bottom: height,
        } as DOMRect
      })
    })
    afterEach(() => spy.mockRestore())

    const fluid = { chart: { width: '100%', height: '100%' } }

    it('sizes the plot for the row a side legend becomes', async () => {
      sizeContainer(800, 360)
      await render({ ...fluid, legend: { position: 'right' } })
      expect(plot().style.height).toBe('360px')

      await map!.updateOptions({ legend: { position: 'bottom' } } as never)
      expect(plot().style.height).toBe('312px')
      expect(map!.viewport.height).toBe(312)

      await map!.updateOptions({ legend: { position: 'left' } } as never)
      expect(plot().style.height).toBe('360px')

      await map!.updateOptions({ legend: { position: 'top' } } as never)
      expect(plot().style.height).toBe('312px')
    })

    it('takes the row back and gives it up when the legend is shown and hidden', async () => {
      sizeContainer(800, 360)
      await render({ ...fluid, legend: { show: false, position: 'bottom' } })
      expect(plot().style.height).toBe('360px')

      await map!.updateOptions({ legend: { show: true } } as never)
      expect(plot().style.height).toBe('312px')

      await map!.updateOptions({ legend: { show: false } } as never)
      expect(plot().style.height).toBe('360px')
    })

    it('sizes both axes in one pass when a responsive rule moves the legend', async () => {
      let notify = () => {}
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            notify = cb
          }
          observe() {}
          disconnect() {}
        },
      )
      sizeContainer(1000, 360)
      await render({
        ...fluid,
        legend: { position: 'right' },
        responsive: [{ breakpoint: 700, options: { legend: { position: 'bottom' } } }],
      })
      expect(plot().style.width).toBe('820px')
      expect(plot().style.height).toBe('360px')

      sizeContainer(600, 360)
      notify()
      await new Promise((r) => setTimeout(r, 10))
      expect(map!.config.legend.position).toBe('bottom')
      expect(plot().style.width).toBe('600px')
      expect(plot().style.height).toBe('312px')
    })
  })

  /**
   * Breakpoints are matched against the width the map is given, before a side
   * legend takes its column out of it. Matched against the plot's width, which
   * is what is left beside the legend, a rule decided the very width it was
   * matched on: at 700px the 900px rule put the legend at the side, the 520px
   * plot beside it matched the 560px rule, which put the legend at the bottom,
   * and the 700px plot under it matched only the 900px rule again. Each turn is
   * a relayout and a size change the observer hears, so a browser flipped the
   * legend about 120 times a second, forever.
   */
  it('settles when one responsive rule moves the legend out of the way of another', async () => {
    let notify = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    sizeContainer(700, 300)
    await render({
      chart: { width: '100%', height: 300 },
      responsive: [
        { breakpoint: 560, options: { legend: { position: 'bottom' } } },
        { breakpoint: 900, options: { legend: { position: 'right' } } },
      ],
    })
    expect(map!.config.legend.position).toBe('right')
    expect(plot().style.width).toBe('520px')

    // A browser notifies after every relayout that changed the map's box, so a
    // layout that does not settle keeps relayouting here as it would there.
    let relayouts = 0
    map!.on('resized', () => relayouts++)
    for (let i = 0; i < 6; i++) {
      notify()
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(relayouts).toBe(0)
    expect(map!.config.legend.position).toBe('right')
    expect(plot().style.width).toBe('520px')

    // Narrower still, the phone rule is the one written for this width.
    sizeContainer(500, 300)
    for (let i = 0; i < 6; i++) {
      notify()
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(relayouts).toBe(1)
    expect(map!.config.legend.position).toBe('bottom')
    expect(plot().style.width).toBe('500px')
  })

  it('runs the bar bottom-to-top on a side legend, and moves the marker in y', async () => {
    await render({ legend: { style: 'gradient', position: 'left' } })
    expect(legendEl().classList.contains('apexmaps-legend--vertical')).toBe(true)

    const bar = el.querySelector('.apexmaps-legend-gradient') as HTMLElement
    expect(bar.style.background).toContain('to top')

    hover(0)
    const low = parseFloat(marker().style.bottom)
    expect(marker().style.left).toBe('')
    hover(0, 'pointerout')
    hover(3)
    expect(parseFloat(marker().style.bottom)).toBeGreaterThan(low)

    // Ticks travel up the bar with it.
    const tick = el.querySelector('.apexmaps-legend-tick') as HTMLElement
    expect(tick.style.bottom).not.toBe('')
    expect(tick.style.left).toBe('')
  })
})
