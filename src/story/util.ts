/**
 * The few core helpers the story module needs, copied so its bundle loads
 * nothing from the core at runtime. Each is a handful of lines; anything
 * larger goes through the host instead. `test/story-util.test.ts` checks
 * every copy against the core original, so the two cannot drift apart.
 *
 * @module story/util
 */
import type { EasingName } from '../types'

/** `core/Locale` `fillTemplate`: `{name}` replaced from `values`, an unknown name kept as written. */
export function fillTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  )
}

/** `core/Config` `hasScenes`: whether a `story` option has at least one scene. */
export function hasScenes(story: unknown): boolean {
  const scenes = (story as { scenes?: unknown } | null | undefined)?.scenes
  return Array.isArray(scenes) && scenes.length > 0
}

/** `core/Layout` `layoutKind`: a layout's kind (`'hex'`, `'dorling'`), or null for none. */
export function layoutKind(layout: unknown): string | null {
  if (layout == null || layout === false || layout === '') return null
  if (typeof layout === 'string') return layout
  if (typeof layout === 'object') {
    const type = (layout as { type?: unknown }).type
    return type == null ? null : String(type)
  }
  return String(layout)
}

/**
 * The easing names `utils/easing` answers to. `satisfies` keeps the list
 * exhaustive: a name added to `EasingName` and not here fails to compile.
 */
export const EASING_NAMES = {
  linear: 1,
  quadIn: 1,
  quadOut: 1,
  quadInOut: 1,
  cubicIn: 1,
  cubicOut: 1,
  cubicInOut: 1,
  quartOut: 1,
  expoOut: 1,
  circOut: 1,
  backOut: 1,
  elasticOut: 1,
} satisfies Record<EasingName, 1>

/** Whether `name` is an easing the core can run. */
export function isEasing(name: unknown): name is EasingName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(EASING_NAMES, name)
}
