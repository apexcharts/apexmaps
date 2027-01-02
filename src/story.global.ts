/** `apexmaps.story.min.js`: registers the story module. Writes one `globalThis` slot; safe under SSR. */
import { installModule } from './modules/contract'
import { story } from './story'

installModule(story)
