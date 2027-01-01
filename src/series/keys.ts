/**
 * Row keys for point series.
 *
 * A point row is keyed by its `id`, else its `name`, else its position, and the
 * renderer keeps one element per key. That makes the element's key an
 * identity, and a name is not one: two towns called Springfield are two rows,
 * and keyed by name alone they drew as one mark, the later row overwriting the
 * earlier one's position, with nothing said. `series.items` still held both, so
 * no count anywhere disagreed.
 *
 * So each row has two keys. `key` is the one the page gave (its id or name) and
 * is what every public surface speaks: events, tooltips, announcements,
 * selection ids and linked maps. `markKey` is the element's, and only the
 * renderer and the lookups back to an element use it. The first row under a
 * key keeps it as its element key too, which keeps a keyed transition across an
 * update for every name that is unique, and a repeat is suffixed by the order it
 * comes in, which is stable for as long as the rows keep their order. That is
 * the best a name can do, so the series also says so under `debug`.
 *
 * A made-up key must never leak out as the row's key: a page would receive an
 * id it never wrote ('Springfield~2'), and a map linked to this one by name
 * would match only the first of the repeats.
 *
 * @module series/keys
 */

import { readText } from './accessors'

export interface RowKey {
  /** The key the page gave: the row's id, else its name, else its position. */
  key: string
  /** The key the renderer keeps the row's element under, unique in the series. */
  markKey: string
}

export class RowKeys {
  private readonly keys: RowKey[] = []
  /** Rows whose id or name was already taken, and were given a suffixed key. */
  private repeats = 0

  /**
   * @param rows Every row of the series, in order.
   * @param fallback The key of a row with neither an id nor a name.
   */
  constructor(rows: readonly unknown[], fallback: (index: number) => string) {
    const given = rows.map((datum, i) =>
      String(readText(datum, 'id') ?? readText(datum, 'name') ?? fallback(i)),
    )
    // Every key a row was given, known before any suffix is made up, so a
    // suffix skips a real id that comes later in the data ('A~2' after two
    // rows named 'A') instead of claiming it and renaming that row.
    const real = new Set(given)
    const taken = new Set<string>()
    for (const key of given) {
      let markKey = key
      if (taken.has(key)) {
        this.repeats++
        let n = 2
        while (taken.has(`${key}~${n}`) || real.has(`${key}~${n}`)) n++
        markKey = `${key}~${n}`
      }
      taken.add(markKey)
      this.keys.push({ key, markKey })
    }
  }

  /** The keys of the row at `index`. */
  at(index: number): RowKey {
    return this.keys[index]
  }

  /** A development-time note when any row had to be given a key of its own. */
  warning(kind: string): string | null {
    if (!this.repeats) return null
    return `${this.repeats} ${kind} row(s) share an id or name with an earlier row, so each was drawn under a key of its own; give rows distinct ids for keys that stay stable when the data is reordered`
  }
}

/** The key a mark's element is kept under: its own when it has one, else its row key. */
export function markKeyOf(item: { key: string; markKey?: string }): string {
  return item.markKey ?? item.key
}
