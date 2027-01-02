/**
 * The contract between the ApexMaps core and its opt-in modules.
 *
 * Imported at runtime by the core and by every module bundle, so it imports
 * nothing and holds nothing but these names and `installModule`.
 */

/** The `globalThis` slot modules are registered in. `_v1` versions the slot's shape, not the contract. */
export const MODULE_SLOT = '__apexmaps_modules_v1__'

/**
 * The host and runtime interfaces in `modules/hosts.ts`, as a number. Bumped
 * by any incompatible change to the interfaces in `modules/hosts.ts`,
 * including `ColumnPixels` and `ColumnRenderer`; a module built for another
 * number is not used (see `findModule`).
 */
export const MODULE_CONTRACT = 1

export type ModuleName = 'story' | 'elevation'

export interface ApexMapsModule<N extends ModuleName = ModuleName, H = never, R = unknown> {
  readonly name: N
  /** `MODULE_CONTRACT` as the module was built. */
  readonly contract: number
  /** The ApexMaps release the module was built from, for warnings only. */
  readonly version: string
  /** The module's stylesheet, minified; injected next to the core sheet in every root a map renders in. */
  readonly css: string
  /** Called once per map, when the map first finds the module. */
  attach(host: H): R
}

export type ModuleSlot = { [K in ModuleName]?: ApexMapsModule<K, any, any>[] }

/**
 * Add a module to the slot. The same object twice is one entry. Writes the
 * slot and nothing else (no DOM, no timers), so it is safe under SSR.
 */
export function installModule(module: ApexMapsModule<ModuleName, any, any>): void {
  const scope = globalThis as Record<string, unknown>
  let slot = scope[MODULE_SLOT] as ModuleSlot | undefined
  if (!slot || typeof slot !== 'object') scope[MODULE_SLOT] = slot = {}
  let list = slot[module.name] as unknown[] | undefined
  // A slot entry that is not a list (written by something else) is replaced, never trusted.
  if (!Array.isArray(list)) (slot as Record<string, unknown>)[module.name] = list = []
  if (!list.includes(module)) list.push(module)
}
