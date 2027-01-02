/**
 * Field accessors shared by every series.
 *
 * Each accepts a key, a dotted path, or a function, so the same option can be
 * written declaratively (`valueField: 'metrics.total'`, which survives
 * serialisation) or imperatively (`valueField: (d) => d.a + d.b`) without the
 * series needing to care which.
 *
 * @module series/accessors
 */

export type FieldAccessor<T> = string | ((datum: unknown) => T | null | undefined)

/** Read a raw field value, resolving dotted paths and accessor functions. */
export function readField(source: unknown, field: FieldAccessor<unknown>): unknown {
  if (source == null) return undefined

  if (typeof field === 'function') return field(source)

  if (typeof field === 'string' && field.includes('.')) {
    return field
      .split('.')
      .reduce<unknown>(
        (acc, key) => (acc == null ? acc : (acc as Record<string, unknown>)[key]),
        source,
      )
  }

  return (source as Record<string, unknown>)[field as string]
}

/**
 * Read a numeric field. Returns null for anything that is not a finite number,
 * so a missing value can never be mistaken for zero.
 */
export function readNumber(source: unknown, field: FieldAccessor<number>): number | null {
  const raw = readField(source, field as FieldAccessor<unknown>)
  if (raw == null || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(n) ? n : null
}

/**
 * Read a category for an ordinal scale. A number stays a number, so numeric
 * codes format and sort as they always did; anything else present becomes its
 * string. Null when absent, or a number that is not finite, exactly as
 * `readNumber` would say. Reading a category as a number is what turned every
 * named category into no-data.
 */
export function readCategory(
  source: unknown,
  field: FieldAccessor<unknown>,
): number | string | null {
  const raw = readField(source, field)
  if (raw == null || raw === '') return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  return String(raw)
}

/**
 * A value as the page's number formatter writes it, a category included.
 *
 * A category goes through the formatter too, so a page that maps categories
 * to display names gets them. The tooltip and the keyboard announcement both
 * come here, so they cannot disagree about it, which they did when only the
 * tooltip passed categories on: a sighted reader saw 'Party B' while a screen
 * reader heard 'blue'. A formatter written for numbers cannot format a
 * category, and the formatter's type says numbers, so one that throws, or that
 * answers NaN (`Intl.NumberFormat`'s `format` does), leaves the category as
 * written rather than failing the hover or speaking "NaN".
 */
export function formatValue(value: number | string, format: (v: number) => string): string {
  if (typeof value === 'number') return format(value)
  try {
    const text = format(value as unknown as number)
    if (typeof text === 'string' && text && !/\bNaN\b/.test(text)) return text
  } catch {
    // Written for numbers; the category below is the honest answer.
  }
  return value
}

/** Read a field as a display string, or undefined when absent. */
export function readText(source: unknown, field: FieldAccessor<string>): string | undefined {
  const raw = readField(source, field as FieldAccessor<unknown>)
  if (raw == null || raw === '') return undefined
  return String(raw)
}

/** Read a `[lon, lat]` pair, tolerating `{lon, lat}`, `{lng, lat}` and array form. */
export function readLonLat(value: unknown): [number, number] | null {
  if (Array.isArray(value) && value.length >= 2) {
    const [lon, lat] = value
    if (
      typeof lon === 'number' &&
      typeof lat === 'number' &&
      Number.isFinite(lon) &&
      Number.isFinite(lat)
    ) {
      return [lon, lat]
    }
    return null
  }

  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    const lon = typeof o.lon === 'number' ? o.lon : typeof o.lng === 'number' ? o.lng : null
    const lat = typeof o.lat === 'number' ? o.lat : null
    if (lon != null && lat != null && Number.isFinite(lon) && Number.isFinite(lat))
      return [lon, lat]
  }

  return null
}

/**
 * Where a point datum is: `lon`/`lat`, `lng`, or a GeoJSON `coordinates` pair.
 * Shared by the series that bin points (a hexbin, a pixel map's heights), so a
 * datum one accepts the other does too.
 */
export function coordinatesOf(datum: {
  lon?: unknown
  lng?: unknown
  lat?: unknown
  coordinates?: unknown
}): [number, number] | null {
  if (Array.isArray(datum.coordinates) && datum.coordinates.length >= 2) {
    const [lon, lat] = datum.coordinates as unknown[]
    if (
      typeof lon === 'number' &&
      typeof lat === 'number' &&
      Number.isFinite(lon) &&
      Number.isFinite(lat)
    ) {
      return [lon, lat]
    }
  }
  const lon = typeof datum.lon === 'number' ? datum.lon : datum.lng
  const lat = datum.lat
  if (
    typeof lon === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lon) &&
    Number.isFinite(lat)
  ) {
    return [lon, lat]
  }
  return null
}
