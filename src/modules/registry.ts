/**
 * The core's side of the module registry: reading the slot, and the warning
 * texts for a module that is missing or built for another contract.
 *
 * Nothing here touches the DOM, and nothing a page writes into the slot can
 * make it throw.
 */
import { MODULE_CONTRACT, MODULE_SLOT } from './contract'
import type { ApexMapsModule, ModuleName } from './contract'
import type { ModuleTypes } from './hosts'

const NAMES: readonly ModuleName[] = ['story', 'elevation']

/** Whether `value` has the shape of an ApexMaps module. Checks shape only, not the contract. */
export function isModule(value: unknown): value is ApexMapsModule<ModuleName, any, any> {
  if (!value || typeof value !== 'object') return false
  const m = value as Record<string, unknown>
  return (
    NAMES.includes(m.name as ModuleName) &&
    typeof m.contract === 'number' &&
    typeof m.attach === 'function' &&
    typeof m.css === 'string'
  )
}

/** What the slot holds for one module name. */
export type Found<N extends ModuleName> =
  /** A copy built for this core's contract. */
  | { module: ModuleTypes[N] }
  /** Copies exist, none on this contract. */
  | { mismatch: ApexMapsModule<N, any, any> }
  /** None registered. */
  | null

/**
 * The first registered copy of `name` built for this core's contract; else the
 * first copy, as a mismatch; else null. "First compatible" rather than
 * "first": a page that loads an old copy by mistake and then the right one
 * still works, and the old copy is reported.
 */
export function findModule<N extends ModuleName>(name: N): Found<N> {
  const slot = (globalThis as Record<string, unknown>)[MODULE_SLOT]
  const raw = slot && typeof slot === 'object' ? (slot as Record<string, unknown>)[name] : null
  const list = (Array.isArray(raw) ? raw : []).filter(
    (m): m is ApexMapsModule<N, any, any> => isModule(m) && m.name === name,
  )
  const compatible = list.find((m) => m.contract === MODULE_CONTRACT)
  if (compatible) return { module: compatible as unknown as ModuleTypes[N] }
  return list.length ? { mismatch: list[0] } : null
}

const IMPORT_LINE: Record<ModuleName, string> = {
  story: "import { story } from 'apexmaps/story'; ApexMaps.use(story)",
  elevation: "import { elevation } from 'apexmaps/elevation'; ApexMaps.use(elevation)",
}

/** What a map draws without each module, as the warnings say it. */
const WITHOUT: Record<ModuleName, string> = {
  story: 'the map draws without scenes',
  elevation: 'the map draws without columns and spikes',
}

/** `Add: <import line>. With script tags, load <file>.` */
function howToAdd(name: ModuleName): string {
  return `Add: ${IMPORT_LINE[name]}. With script tags, load apexmaps.${name}.min.js.`
}

/** The warnings about modules, for the map's diagnostics. */
export type ModuleNote =
  | { kind: 'scenes' }
  | { kind: 'height'; index: number }
  | { kind: 'spike'; index: number }
  | { kind: 'mismatch'; module: ApexMapsModule<ModuleName, any, any>; core: string }
  | { kind: 'failed'; module: ApexMapsModule<ModuleName, any, any>; message: string }

/** The exact warning text for a missing, mismatched or failed module. */
export function moduleNote(note: ModuleNote): string {
  switch (note.kind) {
    case 'scenes':
      return `story.scenes is set, but the story module is not registered, so the map draws its own options without scenes or controls. ${howToAdd('story')}`
    case 'height':
      return `series ${note.index} (pixel) has height, but the elevation module is not registered, so its dots are drawn flat and geo.view.tilt 'auto' stays 0. ${howToAdd('elevation')}`
    case 'spike':
      return `series ${note.index} is a spike series, but the elevation module is not registered, so it is skipped. ${howToAdd('elevation')}`
    case 'mismatch': {
      const m = note.module
      return `apexmaps/${m.name} ${m.version} was built for module contract ${m.contract}, and this ApexMaps ${note.core} needs contract ${MODULE_CONTRACT}, so it is not used and ${WITHOUT[m.name]}. Load the ${m.name} module from the same ApexMaps release.`
    }
    case 'failed': {
      const m = note.module
      return `apexmaps/${m.name} ${m.version} failed to attach to this map (${note.message}), so ${WITHOUT[m.name]}. This is a bug in ApexMaps; please report it with this message.`
    }
  }
}

/** Empty the slot. Tests only: not exported from the package entry. */
export function resetModules(): void {
  delete (globalThis as Record<string, unknown>)[MODULE_SLOT]
}
