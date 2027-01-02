/**
 * The core functions handed to each module through its host, so a module
 * bundle carries none of them. Every entry is in the core bundle for the
 * core's own use already; the kits cost only their property names.
 */
import { html, svg, remove } from '../utils/dom'
import { createScale, formatNumber } from '../scales/Scale'
import { createSizeScale } from '../scales/SizeScale'
import {
  mix,
  parseColor,
  rgbToOklab,
  darken,
  clearColorCache,
  withColorScope,
} from '../scales/Color'
import { readNumber, readText, coordinatesOf } from '../series/accessors'
import { RowKeys } from '../series/keys'
import { rowPositions } from '../series/positions'
import { projectVisible } from '../geo/Placement'
import { addToTotals, aggregateOf, emptyTotals } from '../geo/Hexbin'
import { dotPath, dotTail, nearestCells, rowRatio, latticeFor } from '../geo/PixelGrid'
import { nominalSpacing, defaultGeoSpacing } from '../series/Pixel'
import { clusterLevel, levelScale } from '../geo/Cluster'
import { motionBudget } from '../utils/motion'
import { resolveEase } from '../utils/easing'
import { orderFromPoint } from '../renderers/LevelReveal'
import { fillTemplate } from '../core/Locale'
import { Tooltip } from '../components/Tooltip'
import type { ElevationKit, StoryKit } from './hosts'

export const storyKit: StoryKit = Object.freeze({ html, svg, remove })

export const elevationKit: ElevationKit = Object.freeze({
  createScale,
  createSizeScale,
  formatNumber,
  mix,
  parseColor,
  rgbToOklab,
  darken,
  clearColorCache,
  withColorScope,
  readNumber,
  readText,
  coordinatesOf,
  RowKeys,
  rowPositions,
  projectVisible,
  addToTotals,
  aggregateOf,
  emptyTotals,
  dotPath,
  dotTail,
  nearestCells,
  rowRatio,
  latticeFor,
  nominalSpacing,
  defaultGeoSpacing,
  clusterLevel,
  levelScale,
  motionBudget,
  resolveEase,
  orderFromPoint,
  html,
  svg,
  remove,
  fillTemplate,
  // `defaultTitle` does not use `this`, so it is safe unbound.
  featureTitle: Tooltip.defaultTitle,
})
