import { describe, it, expect } from 'vitest'
import { applyResponsive, buildConfig, passedOption, seriesDefaults } from '../src/core/Config'
import type { Series } from '../src/types'

/**
 * Config defaults and the series classes have to agree.
 *
 * The classes each carry a `config.x ?? default` fallback, but config always wins,
 * so a value set in `seriesDefaults` makes the class's own default unreachable.
 * That is how arcs ended up fully opaque with `?? 0.75` sitting in dead code. These
 * tests pin the resolved values so the two cannot drift apart again.
 */
describe('per-series defaults', () => {
  const resolved = (type: string) => {
    const config = buildConfig({ series: [{ type, data: [] }] } as never)
    return config.series[0] as Series & { opacity?: number; stroke?: { width?: number } }
  }

  it('gives each series type its own opacity', () => {
    expect(resolved('choropleth').opacity).toBe(1)
    expect(resolved('bubble').opacity).toBe(0.85)
    expect(resolved('arc').opacity).toBe(0.75)
    expect(resolved('line').opacity).toBe(0.9)
    expect(resolved('marker').opacity).toBe(0.9)
  })

  it('gives each series type its own stroke', () => {
    expect(resolved('choropleth').stroke?.width).toBe(0.5)
    expect(resolved('bubble').stroke?.width).toBe(1)
    expect(resolved('marker').stroke?.width).toBe(1.5)
    // Arcs and lines are strokes themselves; a second outline is meaningless.
    expect(resolved('arc').stroke).toBeUndefined()
    expect(resolved('line').stroke).toBeUndefined()
  })

  it('still applies the shared defaults', () => {
    const marker = seriesDefaults('marker')
    expect(marker.visible).toBe(true)
    expect(marker.valueField).toBe('value')
    expect(marker.fuzzyJoin).toBe(false)
  })

  it('lets the caller override any of it', () => {
    const config = buildConfig({
      series: [{ type: 'marker', data: [], opacity: 0.2, stroke: { width: 4 } }],
    } as never)
    const series = config.series[0] as { opacity: number; stroke: { width: number } }
    expect(series.opacity).toBe(0.2)
    expect(series.stroke.width).toBe(4)
  })
})

/**
 * Overlapping breakpoints: the narrowest matching rule has the last word.
 *
 * A phone rule and a tablet rule that both set `legend.position` both match a
 * 400px container, and the phone rule is the one written for it. The rules
 * used to be merged widest last, so the tablet layout won on every phone. The
 * pair is the one `examples/theming.html` ships, tried in both orders because
 * the docs promise the order they are declared in does not matter.
 */
describe('responsive', () => {
  const phone = {
    breakpoint: 560,
    options: { legend: { position: 'bottom' }, dataLabels: { enabled: false } },
  }
  const tablet = { breakpoint: 900, options: { legend: { position: 'right' } } }

  for (const [order, rules] of [
    ['narrow first', [phone, tablet]],
    ['wide first', [tablet, phone]],
  ] as const) {
    it(`lets the narrowest matching breakpoint win (${order})`, () => {
      const options = { legend: { position: 'top' }, responsive: rules } as never
      const at = (width: number) => applyResponsive(buildConfig(options), width)

      expect(at(400).legend.position).toBe('bottom')
      expect(at(400).dataLabels.enabled).toBe(false)

      // Only the tablet rule matches here, and the phone rule's keys stay unset.
      expect(at(700).legend.position).toBe('right')
      expect(at(700).dataLabels.enabled).toBe(buildConfig(options).dataLabels.enabled)

      expect(at(1000).legend.position).toBe('top')
      expect(passedOption(options, 400, ['dataLabels', 'enabled'])).toBe(true)
      expect(passedOption(options, 700, ['dataLabels', 'enabled'])).toBe(false)
    })
  }
})
