/**
 * `apexmaps/elevation`: pixel columns that stand off the map, and spike series.
 * `import { elevation } from 'apexmaps/elevation'; ApexMaps.use(elevation)`, or
 * load `apexmaps.elevation.min.js` with a script tag, before or after
 * `apexmaps.min.js`. Importing this file has no side effect.
 *
 * Not built yet: the elevation code still ships inside the core, so this entry
 * only registers the module and is never attached to a map.
 *
 * @module elevation
 */
import { MODULE_CONTRACT } from './modules/contract'
import type { ElevationModule } from './modules/hosts'
import { RELEASE } from './release.generated'
import css from './elevation/elevation.css'

export const elevation: ElevationModule = Object.freeze({
  name: 'elevation',
  contract: MODULE_CONTRACT,
  version: RELEASE.version,
  css,
  attach(): never {
    throw new Error('apexmaps/elevation: not built yet')
  },
})
export type { ElevationModule } from './modules/hosts'
