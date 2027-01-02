/**
 * What `geo.layout` asks for, read in one place.
 *
 * The option takes a bare name (`'hex'`, `'dorling'`) or an options object,
 * and everything that has to know which representation is wanted (where the
 * geometry comes from, whether an update changed it, the licence gate while
 * the map is still loading) asks here rather than comparing the option itself.
 * Comparing it directly is how `'dorling'` and `{ type: 'dorling' }` came to
 * mean different things, and how an object layout, which the options merge
 * copies on every update, read as changed on every update.
 *
 * @module core/Layout
 */

import type { DorlingLayoutOptions, LayoutOption, SizeOptions } from '../types'

/** A Dorling layout with its options filled in from the short form. */
export interface DorlingLayout {
  kind: 'dorling'
  size: SizeOptions
  gap?: number
  name?: string
}

/**
 * Which representation `layout` asks for: `'hex'`, `'dorling'`, or null for the
 * real boundaries.
 *
 * A name this build does not know is passed through as written, so the map
 * can refuse it by that name rather than quietly drawing the boundaries.
 */
export function layoutKind(layout: unknown): string | null {
  if (layout == null || layout === false || layout === '') return null
  if (typeof layout === 'string') return layout
  if (typeof layout === 'object') {
    const type = (layout as { type?: unknown }).type
    return type == null ? null : String(type)
  }
  return String(layout)
}

/** The Dorling options `layout` asks for, or null when it asks for something else. */
export function dorlingLayout(layout: LayoutOption | undefined): DorlingLayout | null {
  if (layoutKind(layout) !== 'dorling') return null
  const options = (
    typeof layout === 'object' && layout ? layout : {}
  ) as Partial<DorlingLayoutOptions>
  return {
    kind: 'dorling',
    size: { ...(options.size ?? {}) },
    gap: typeof options.gap === 'number' && options.gap >= 0 ? options.gap : undefined,
    name: typeof options.name === 'string' && options.name ? options.name : undefined,
  }
}

/**
 * Whether two `layout` values ask for the same picture.
 *
 * By kind, then by what the options say: JSON for the plain values, and the
 * function itself for a function `size.field`, since two accessors that happen
 * to print alike need not read the same number.
 */
export function sameLayout(a: unknown, b: unknown): boolean {
  if (a === b) return true
  const kind = layoutKind(a)
  if (kind !== layoutKind(b)) return false
  if (kind !== 'dorling') return true
  const x = dorlingLayout(a as LayoutOption)
  const y = dorlingLayout(b as LayoutOption)
  if (!x || !y) return false
  if (typeof x.size.field === 'function' || typeof y.size.field === 'function') {
    if (x.size.field !== y.size.field) return false
  }
  return dorlingKey(x) === dorlingKey(y)
}

/**
 * The options that decide how a size becomes a radius: `scale`, `range` and
 * `domain`. The field is left out on purpose, because what it decides is the
 * numbers, and those are compared as numbers: a new field or a new accessor
 * that reads the same numbers draws the same circles.
 */
export function dorlingSizeKey({ size }: DorlingLayout): string {
  return JSON.stringify([size.scale ?? null, size.range ?? null, size.domain ?? null])
}

/** The plain values of a Dorling layout, in a fixed order whatever order they were written in. */
function dorlingKey({ size, gap, name }: DorlingLayout): string {
  return JSON.stringify([
    typeof size.field === 'function' ? null : (size.field ?? null),
    size.scale ?? null,
    size.range ?? null,
    size.domain ?? null,
    gap ?? null,
    name ?? null,
  ])
}
