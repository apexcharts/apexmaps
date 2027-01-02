/**
 * `apexmaps/story`: scenes that drive the camera, drilldown, layout and data.
 * `import { story } from 'apexmaps/story'; ApexMaps.use(story)`, or load
 * `apexmaps.story.min.js` with a script tag, before or after `apexmaps.min.js`.
 * Importing this file has no side effect.
 *
 * Not built yet: the story code still ships inside the core, so this entry only
 * registers the module and is never attached to a map.
 *
 * @module story
 */
import { MODULE_CONTRACT } from './modules/contract'
import type { StoryModule } from './modules/hosts'
import { RELEASE } from './release.generated'
import css from './story/story.css'

export const story: StoryModule = Object.freeze({
  name: 'story',
  contract: MODULE_CONTRACT,
  version: RELEASE.version,
  css,
  attach(): never {
    throw new Error('apexmaps/story: not built yet')
  },
})
export type { StoryModule } from './modules/hosts'
