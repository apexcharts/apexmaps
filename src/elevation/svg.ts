/**
 * Small SVG helpers the column and spike layers share.
 *
 * @module elevation/svg
 */

/** A globe's disc in world space, which far spikes are clipped to the outside of. */
export interface DiscSpec {
  cx: number
  cy: number
  r: number
}

/** Two decimals: a spike is a few pixels across, and more digits are bytes. */
export function round2(v: number): number {
  return Math.round(v * 100) / 100
}

/**
 * Everything but a circle: a rectangle three plot sizes across, with the disc
 * cut out of it under the even-odd rule, so a clip to it keeps what stands
 * past the limb and drops what lies over the globe's face.
 */
export function outsideDisc(cx: number, cy: number, r: number, w: number, h: number): string {
  const c = (v: number) => round2(v)
  return (
    `M${-w},${-h}H${2 * w}V${2 * h}H${-w}Z` +
    `M${c(cx - r)},${c(cy)}A${c(r)},${c(r)} 0 1,0 ${c(cx + r)},${c(cy)}` +
    `A${c(r)},${c(r)} 0 1,0 ${c(cx - r)},${c(cy)}Z`
  )
}

/**
 * Put `wanted` in `parent` in that order, touching the DOM only when the
 * order on screen differs: re-appending moves an element, and a flat map whose
 * order has not changed should cost nothing.
 */
export function reorder(parent: Element, wanted: readonly Element[]): void {
  const current = parent.children
  let same = current.length === wanted.length
  for (let i = 0; same && i < wanted.length; i++) same = current[i] === wanted[i]
  if (same) return
  for (const el of wanted) parent.appendChild(el)
}
