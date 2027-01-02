/** `apexmaps.elevation.min.js`: registers the elevation module. Writes one `globalThis` slot; safe under SSR. */
import { installModule } from './modules/contract'
import { elevation } from './elevation'

installModule(elevation)
