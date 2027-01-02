/**
 * `apexmaps/story`: scenes that drive the camera, drilldown, layout and data.
 * `import { story } from 'apexmaps/story'; ApexMaps.use(story)`, or load
 * `apexmaps.story.min.js` with a script tag, before or after `apexmaps.min.js`.
 * Importing this file has no side effect.
 *
 * @module story
 */
import { MODULE_CONTRACT } from './modules/contract'
import type { StoryModule } from './modules/hosts'
import { RELEASE } from './release.generated'
import css from './story/story.css'
import { attachStory } from './story/runtime'

export const story: StoryModule = Object.freeze({
  name: 'story',
  contract: MODULE_CONTRACT,
  version: RELEASE.version,
  css,
  attach: attachStory,
})
export type { Story } from './story/Story'
export type { StoryModule } from './modules/hosts'
