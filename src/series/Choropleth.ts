/**
 * Choropleth series.
 *
 * Fills administrative areas by value. The series owns three decisions that
 * change what the map says, so all three are explicit and inspectable:
 *
 * 1. **The join** (which datum belongs to which feature), delegated to
 *    `data/Join.js` and reported rather than silently failed.
 * 2. **Normalisation** (`normalizeBy`), because mapping counts across unequal
 *    areas is the most common way to publish a misleading choropleth. When it is
 *    used, the legend title says so.
 * 3. **Classification**, delegated to `scales/Scale.js` and exposed in the legend.
 *
 * @module series/Choropleth
 */

import { resolveJoin } from '../data/Join'
import { resolvePattern } from '../renderers/Paint'
import { createScale, DARK_NULL_COLOR, Scale } from '../scales/Scale'
import { colorScopeElement, withColorScope } from '../scales/Color'
import { formatValue, readCategory, readNumber } from './accessors'
import type { JoinResult } from '../data/Join'
import type { FeaturePaint } from '../renderers/Paint'
import type {
  ChoroplethSeriesOptions,
  FillContext,
  LegendItem,
  NormalizedFeature,
  NormalizedGeo,
  PatternFillOptions,
  PixelSeriesOptions,
  ResolvedPattern,
  SeriesFillOptions,
} from '../types'

/** What the map's theme hands a feature series, below anything its own options say. */
export interface FeatureSeriesTheme {
  /** `theme.palette`: the scale's palette when the series names none. */
  palette?: string
  /** The theme's categorical palette, for an ordinal scale with none named. */
  categorical?: readonly string[]
  /** The no-data fill when the scale names none. Absent: the mode's default. */
  nullColor?: string
}

export class ChoroplethSeries {
  /*
   * Widened to admit `series/Pixel`, which is this series with a different
   * mark. Everything that asks `instanceof ChoroplethSeries` (the legend, the
   * legend arrow, the accessible summary) is asking about the join and the
   * scale, and gets the right answer for both.
   */
  static readonly type: 'choropleth' | 'pixel' = 'choropleth'
  static readonly kind = 'features' as const

  readonly type: 'choropleth' | 'pixel' = 'choropleth'
  readonly kind = 'features' as const
  readonly config: ChoroplethSeriesOptions | PixelSeriesOptions
  readonly geo: NormalizedGeo
  readonly index: number
  readonly id: string
  readonly theme: FeatureSeriesTheme
  readonly dark: boolean
  /**
   * `locale.noData` when the caller set one. Left undefined otherwise, so the
   * English announcement keeps its mid-sentence "no data" rather than taking
   * the capitalised legend label.
   */
  readonly noData: string | undefined
  readonly warnings: string[] = []
  /** Class indices muted via the legend. */
  readonly mutedClasses = new Set<number>()
  readonly join: JoinResult
  /**
   * One value per feature index: a number, or on an ordinal scale the category
   * as the data gives it (see `_computeValues`).
   */
  readonly values: Map<number, number | string | null>
  readonly scale: Scale
  /**
   * The map element in scope at construction. Pattern inks are worked out when a
   * feature is painted, which a legend toggle or a globe frame does long after
   * the build, and a palette token set on the map must still resolve there.
   */
  private readonly colorScope = colorScopeElement()

  constructor({
    config,
    geo,
    index,
    theme,
    dark = false,
    noData,
  }: {
    /** Series config, already merged with defaults. */
    config: ChoroplethSeriesOptions | PixelSeriesOptions
    geo: NormalizedGeo
    /** Series index, used for the stable series id. */
    index: number
    theme?: FeatureSeriesTheme
    /** Dark mode, already resolved from `theme.mode` (`'auto'` included). */
    dark?: boolean
    /** `locale.noData`, only when the caller set it. */
    noData?: string
  }) {
    this.config = config
    this.geo = geo
    this.index = index
    this.id = `s${index}`
    this.theme = theme ?? {}
    this.dark = dark
    this.noData = noData

    this.join = resolveJoin({
      features: geo.features,
      data: config.data || [],
      joinBy: config.joinBy,
      geoKeyField: geo.keyField,
      fuzzy: !!config.fuzzyJoin,
    })

    this.values = this._computeValues()
    this.scale = createScale([...this.values.values()], this._scaleOptions(), {
      categorical: this.theme.categorical,
    })
    this.warnings.push(...this.scale.warnings)
  }

  private _scaleOptions() {
    const s = this.config.scale ?? {}
    return {
      ...s,
      palette: s.palette ?? this.theme.palette,
      // No-data follows the theme, so the legend's last swatch and every
      // unmatched feature stay no-data rather than reading as the top class.
      nullColor: s.nullColor ?? this.theme.nullColor ?? (this.dark ? DARK_NULL_COLOR : undefined),
      nullLabel: s.nullLabel ?? this.noData,
    }
  }

  /** Whether the scale colours by category rather than by amount. */
  private get ordinal(): boolean {
    return this.config.scale?.type === 'ordinal'
  }

  /**
   * Resolve one value per feature index, applying `normalizeBy`.
   *
   * An ordinal scale keeps each category as the data gives it. Read as numbers,
   * category names were all no-data before the scale saw them, so a map of
   * election winners drew every area grey with a legend of only "No data". A
   * category is not an amount, so it is never divided by `normalizeBy`.
   */
  private _computeValues(): Map<number, number | string | null> {
    const { valueField = 'value', normalizeBy } = this.config
    const out = new Map<number, number | string | null>()
    let normalizeMisses = 0

    if (this.ordinal) {
      if (normalizeBy) {
        this.warnings.push(
          `normalizeBy "${normalizeBy}" does not apply to an ordinal scale, whose values are categories; it is ignored`,
        )
      }
      for (const feature of this.geo.features) {
        const datum = this.join.byFeatureIndex.get(feature.index)
        out.set(feature.index, datum == null ? null : readCategory(datum, valueField))
      }
      return out
    }

    for (const feature of this.geo.features) {
      const datum = this.join.byFeatureIndex.get(feature.index)
      if (datum == null) {
        out.set(feature.index, null)
        continue
      }

      let raw = readNumber(datum, valueField)
      if (raw == null) {
        out.set(feature.index, null)
        continue
      }

      if (normalizeBy) {
        const denom = readNumber(datum, normalizeBy) ?? readNumber(feature.properties, normalizeBy)
        if (denom == null || denom === 0) {
          normalizeMisses++
          out.set(feature.index, null)
          continue
        }
        raw = raw / denom
      }

      out.set(feature.index, raw)
    }

    if (normalizeMisses) {
      this.warnings.push(
        `normalizeBy "${normalizeBy}" was missing or zero for ${normalizeMisses} feature(s); they render as no-data`,
      )
    }
    return out
  }

  /**
   * The feature's value, or null for no data.
   *
   * On an ordinal scale this is the category, which may be a string. The value
   * types the callbacks and events declare say `number | null`, because every
   * other scale reads amounts and widening them would break pages that do
   * arithmetic on the value, so the category is passed through under that type
   * rather than being dropped: a page colouring by category gets its category.
   */
  valueFor(feature: NormalizedFeature): number | null {
    return (this.values.get(feature.index) ?? null) as number | null
  }

  datumFor(feature: NormalizedFeature): unknown {
    return this.join.byFeatureIndex.get(feature.index)
  }

  /**
   * Fill for a feature, honouring legend muting.
   *
   */
  fillFor(feature: NormalizedFeature): string {
    const value = this.valueFor(feature)
    if (value == null) return this.scale.nullColor
    if (this.mutedClasses.size && this.mutedClasses.has(this.scale.classIndex(value))) {
      return this.scale.nullColor
    }
    return this.scale.color(value)
  }

  /**
   * Texture for a feature, or null to leave it on its flat fill.
   *
   * No-data and legend-muted features are never textured. Both are absences, and
   * a pattern over an absence reads as one more category: the reader would see
   * six things on a five-class map.
   */
  paintFor(feature: NormalizedFeature): FeaturePaint | null {
    const fill = this.fillOptions
    if (!fill?.pattern && !fill?.image) return null

    const value = this.valueFor(feature)
    if (value == null) return null
    if (this.mutedClasses.size && this.mutedClasses.has(this.scale.classIndex(value))) return null

    const color = this.scale.color(value)
    const context: FillContext = {
      key: feature.key,
      name: feature.name,
      value,
      datum: this.datumFor(feature),
      properties: feature.properties,
      color,
      classIndex: this.scale.continuous ? -1 : this.scale.classIndex(value),
    }

    // Image before pattern: a picture and a texture in the same area fight, and
    // the picture is the more specific request.
    if (fill.image) {
      const { src, fit = 'cover', background, opacity = 1 } = fill.image
      const resolved = typeof src === 'function' ? src(context) : src
      if (resolved) {
        return {
          kind: 'image',
          color,
          image: { src: resolved, fit, background: background ?? color, opacity },
        }
      }
    }

    if (fill.pattern) {
      const options = typeof fill.pattern === 'function' ? fill.pattern(context) : fill.pattern
      if (options) return { kind: 'pattern', color, pattern: this._resolvePattern(options, color) }
    }

    return null
  }

  /** Whether any feature could be textured, which decides how cheap a redraw can be. */
  get painted(): boolean {
    const fill = this.fillOptions
    return !!(fill?.pattern || fill?.image)
  }

  /** Pattern and image fills. A pixel map has none: its dots are the texture. */
  protected get fillOptions(): SeriesFillOptions | undefined {
    return 'fill' in this.config ? this.config.fill : undefined
  }

  /** Returns the new muted state. */
  toggleClass(classIndex: number): boolean {
    if (this.mutedClasses.has(classIndex)) {
      this.mutedClasses.delete(classIndex)
      return false
    }
    this.mutedClasses.add(classIndex)
    return true
  }

  /**
   * Legend title, made honest automatically: a normalised series says what it is
   * a rate of, so the reader is never left guessing whether they are looking at
   * counts or rates.
   *
   */
  legendTitle(): string | undefined {
    const name = this.config.name
    // An ordinal scale ignores normalizeBy, so its title must not claim a rate.
    if (!this.config.normalizeBy || this.ordinal) return name
    const per = `per ${this.config.normalizeBy}`
    return name ? `${name} (${per})` : per
  }

  legendItems(options?: { includeNull?: boolean; format?: (v: number) => string }): LegendItem[] {
    const hasNull = [...this.values.values()].some((v) => v == null)
    const items = this.scale.legendItems({ includeNull: hasNull, ...options })
    return this.fillOptions?.pattern ? items.map((item, i) => this._patternedItem(item, i)) : items
  }

  /**
   * Put the class's own tile on its swatch.
   *
   * A patterned map with flat swatches tells the reader the texture is decoration,
   * which is the opposite of the point when the tile is what distinguishes two
   * classes on a photocopy. Skipped for the no-data entry, which is never textured,
   * and for a continuous scale, whose legend is a bar rather than swatches.
   */
  private _patternedItem(item: LegendItem, index: number): LegendItem {
    const pattern = this.fillOptions?.pattern
    if (!pattern || item.isNull || this.scale.continuous) return item

    // The value the class stands for. A function form asks about a feature, and the
    // honest answer for a swatch is the middle of the range it covers.
    const value =
      item.from != null && item.to != null ? (item.from + item.to) / 2 : (item.from ?? 0)
    const options =
      typeof pattern === 'function'
        ? pattern({
            key: '',
            value,
            datum: undefined,
            color: item.color,
            classIndex: index,
          })
        : pattern
    if (!options) return item

    return { ...item, pattern: this._resolvePattern(options, item.color) }
  }

  private _resolvePattern(options: PatternFillOptions, color: string): ResolvedPattern {
    if (!this.colorScope) return resolvePattern(options, color)
    return withColorScope(this.colorScope, () => resolvePattern(options, color))
  }

  /**
   * What the keyboard announces for a feature: its name, the series, the value.
   *
   * The map passes the default tooltip's name and value formatting, so the
   * spoken text and the shown text cannot disagree: a page that formats its
   * tooltip values (a locale's minus sign, a unit, a fixed precision) gets the
   * same formatting read aloud. A feature with no value says the series'
   * `scale.nullLabel` when the page set one, as the tooltip shows it, and the
   * locale's no-data wording otherwise. Plain text, since it is written to
   * `textContent`.
   */
  describe(
    feature: NormalizedFeature,
    { name, format }: { name: string; format: (value: number) => string },
  ): string {
    const value = this.values.get(feature.index) ?? null
    if (value == null) return `${name}, ${this.config.scale?.nullLabel ?? this.noData ?? 'no data'}`
    const label = this.legendTitle() ?? 'value'
    // A category goes through the format as the tooltip's does (see
    // `formatValue`), and stays as written when the format only reads numbers.
    return `${name}, ${label} ${formatValue(value, format)}`
  }

  /**
   * Cartographic sanity checks, surfaced in dev mode only.
   *
   * The count-versus-rate check is the one that matters: it is the difference
   * between "where are the people" and "where is the phenomenon", and it is the
   * error that gets published most often.
   */
  advise(): string[] {
    const notes: string[] = []
    const values = [...this.values.values()].filter((v): v is number => typeof v === 'number')
    if (!values.length) return notes

    const looksLikeCounts =
      !this.config.normalizeBy &&
      values.every((v) => Number.isInteger(v)) &&
      Math.max(...values) > 1000

    if (looksLikeCounts) {
      notes.push(
        'values look like raw counts (large integers) on an area fill. Choropleths of counts mostly redraw ' +
          'the population map. Consider normalizeBy, or a bubble series which is immune to area bias.',
      )
    }

    if (this.scale.classes > 7 && !this.scale.continuous) {
      notes.push(
        `${this.scale.classes} classes exceeds what most readers can distinguish in a filled map; 5 to 7 is the practical ceiling.`,
      )
    }

    const [lo, hi] = this.scale.domain
    if (lo < 0 && hi > 0 && this.scale.paletteName && !isDiverging(this.scale.paletteName)) {
      notes.push(
        `data straddles zero but palette "${this.scale.paletteName}" is sequential, which hides the sign. Use a diverging palette such as "rdbu".`,
      )
    }

    return notes
  }
}

function isDiverging(name: string): boolean {
  return ['rdbu', 'brbg', 'piyg', 'spectral', 'rdylgn'].includes(name)
}
