/**
 * The series a map can draw, as one union, and the test for the one kind the
 * core never constructs itself: a spike series comes from the elevation
 * module (see `modules/hosts`), so the core knows it by its `kind` rather than
 * by its class.
 *
 * @module series/kinds
 */
import type { ChoroplethSeries } from './Choropleth'
import type { BubbleSeries } from './Bubble'
import type { ArcSeries } from './Arc'
import type { LineSeries } from './Line'
import type { MarkerSeries } from './Marker'
import type { HexbinSeries } from './Hexbin'
import type { BaseFeatures } from './BaseFeatures'
import type { SpikeSeriesView } from '../modules/hosts'

/** Anything the renderer can draw. */
export type AnySeries =
  | ChoroplethSeries
  | BubbleSeries
  | ArcSeries
  | LineSeries
  | MarkerSeries
  | HexbinSeries
  | SpikeSeriesView
  | BaseFeatures

/** The series whose rows are marks a reader can walk to one by one: points and routes. */
export type ItemSeries = BubbleSeries | MarkerSeries | ArcSeries | LineSeries | SpikeSeriesView

/** Whether a series is a spike series, built by the elevation module. */
export function isSpike(series: unknown): series is SpikeSeriesView {
  return (series as { kind?: unknown } | null)?.kind === 'spikes'
}
