/**
 * Registers both opt-in modules for every test file, as an app would at
 * start-up (see `setupFiles` in vitest.config.ts). It imports no `ApexMaps`,
 * so pure unit files stay light, and it touches no DOM, so node-environment
 * files can run it too. Tests of the core without a module reset the slot
 * around themselves.
 */
import { installModule } from '../../src/modules/contract'
import { resetModules } from '../../src/modules/registry'
import { story } from '../../src/story'
import { elevation } from '../../src/elevation'

// Reset first: each test file has its own module graph, and a copy left in the
// slot by an earlier file would hand this file's maps another graph's classes.
resetModules()
installModule(story)
installModule(elevation)
