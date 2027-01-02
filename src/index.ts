/**
 * Package entry point.
 *
 * Re-exports the public types alongside the class so consumers can annotate their
 * own option objects, which is the main reason this package is TypeScript.
 *
 * @module index
 */

import ApexMaps from './ApexMaps'

export { ApexMaps }
export default ApexMaps

export type {
  A11yAnnouncementContext,
  A11yOptions,
  AnnotationConnector,
  AnnotationLabel,
  AnnotationMarker,
  AnnotationOptions,
  ApexMapsOptions,
  ApexMapsEventMap,
  ApexMapsEventName,
  ArcDatum,
  ArcSeriesOptions,
  AreaAnnotation,
  BubbleDatum,
  BubbleSeriesOptions,
  CameraState,
  ChoroplethSeriesOptions,
  ChartOptions,
  ClusterOptions,
  DataLabelOptions,
  DrilldownContext,
  DrilldownOptions,
  FeatureAnnotation,
  FeatureEventPayload,
  FillContext,
  GeoInput,
  GeoOptions,
  HeightOptions,
  ImageFillOptions,
  InteractionOptions,
  JoinSpec,
  LegendItem,
  LineDatum,
  LineSeriesOptions,
  LegendOptions,
  LocaleOptions,
  LonLat,
  MapSource,
  MarkerDatum,
  MarkerSeriesOptions,
  MarkerShape,
  NormalizedFeature,
  Padding,
  PatternFillOptions,
  PatternType,
  PixelHeightOptions,
  PixelSeriesOptions,
  PixelShape,
  PointAnnotation,
  PaletteName,
  ProjectionName,
  ProjectionSpec,
  ResponsiveRule,
  ScaleOptions,
  ScaleType,
  SelectionOptions,
  Series,
  SeriesFillOptions,
  SeriesLabelOptions,
  SeriesType,
  SizeOptions,
  SizeLegendEntry,
  SpikeHeightOptions,
  SpikeSeriesOptions,
  StatesOptions,
  StrokeOptions,
  ThemeOptions,
  TileCoord,
  TileOptions,
  TileRequest,
  TooltipContext,
  TooltipOptions,
  ViewChangePayload,
  ZoomControlsOptions,
  ZoomControlsPosition,
} from './types'

export type { ExportOptions } from './export/Exporter'
export type { MapMeta } from './core/MapRegistry'
export type {
  LayoutPack,
  LayoutOptions,
  LayoutGrid,
  LayoutOrientation,
  LayoutOffset,
  LayoutCell,
} from './geo/HexLayout'
export type { Palette, PaletteKind } from './scales/Palettes'
export type { JoinResult, JoinSuggestion } from './data/Join'
