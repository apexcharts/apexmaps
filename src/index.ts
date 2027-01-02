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
  BBox4,
  BubbleDatum,
  BubbleSeriesOptions,
  CameraState,
  ChoroplethSeriesOptions,
  ChartOptions,
  ClusterOptions,
  DataLabelOptions,
  DrilldownContext,
  DorlingLayoutOptions,
  DrilldownOptions,
  EasingName,
  FeatureAnnotation,
  FeatureEventPayload,
  FillContext,
  GeoInput,
  GeoOptions,
  HeightOptions,
  ImageFillOptions,
  InteractionOptions,
  JoinSpec,
  LayoutOption,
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
  RotateAngles,
  ScenePayload,
  SceneTrigger,
  ScaleOptions,
  ScaleType,
  SelectionOptions,
  Series,
  SetViewOptions,
  SeriesFillOptions,
  SeriesLabelOptions,
  SeriesType,
  SizeOptions,
  SizeLegendEntry,
  SpikeHeightOptions,
  SpikeSeriesOptions,
  StatesOptions,
  StoryAutoplayOptions,
  StoryControlsOptions,
  StoryControlsPosition,
  StoryOptions,
  StoryScene,
  StoryScrollOptions,
  StrokeOptions,
  ThemeOptions,
  TileCoord,
  TileOptions,
  TileRequest,
  TooltipContext,
  TooltipOptions,
  ViewCenter,
  ViewChangePayload,
  ViewFit,
  ViewTarget,
  ViewTransition,
  ViewTurn,
  ZoomControlsOptions,
  ZoomControlsPosition,
} from './types'

export type { ExportOptions } from './export/Exporter'
export type { Story } from './story/Story'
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
export type { ApexMapsModule, ModuleName } from './modules/contract'
