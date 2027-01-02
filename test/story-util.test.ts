import { describe, expect, it } from 'vitest'
import * as util from '../src/story/util'
import { fillTemplate } from '../src/core/Locale'
import { layoutKind } from '../src/core/Layout'
import { hasScenes } from '../src/core/Config'
import { EASINGS } from '../src/utils/easing'

/**
 * The story module copies a few core helpers so its bundle loads no core code.
 * A copy that drifts is silent: a layout kind or an easing the core accepts and
 * the story resolver refuses. So each copy is checked against its original.
 */
describe('the story module helpers match the core', () => {
  it('layoutKind', () => {
    const inputs: unknown[] = [
      null,
      undefined,
      false,
      '',
      'hex',
      'dorling',
      { type: 'dorling' },
      { type: 'dorling', gap: 2 },
      {},
      { type: null },
      3,
      true,
    ]
    for (const input of inputs) expect(util.layoutKind(input)).toBe(layoutKind(input))
  })

  it('the easing names', () => {
    expect(Object.keys(util.EASING_NAMES).sort()).toEqual(Object.keys(EASINGS).sort())
    for (const name of Object.keys(EASINGS)) expect(util.isEasing(name)).toBe(true)
    for (const name of ['', 'toString', 'constructor', 'cubic', 3, null]) {
      expect(util.isEasing(name)).toBe(false)
    }
  })

  it('fillTemplate', () => {
    const cases: [string, Record<string, string | number>][] = [
      ['Scene {index} of {count}', { index: 2, count: 7 }],
      ['Scene {index} of {count}: {label}', { index: 1, count: 3 }],
      ['{a}{a} and {b}', { a: 'x', b: 0 }],
      ['no placeholders', {}],
      ['{ spaced } {missing}', { spaced: 'no' }],
    ]
    for (const [template, values] of cases) {
      expect(util.fillTemplate(template, values)).toBe(fillTemplate(template, values))
    }
  })

  it('hasScenes', () => {
    const inputs: unknown[] = [
      null,
      undefined,
      {},
      { scenes: [] },
      { scenes: [{ id: 'a' }] },
      { scenes: 'a' },
      { scenes: {} },
      'story',
    ]
    for (const input of inputs) expect(util.hasScenes(input)).toBe(hasScenes(input))
  })
})
