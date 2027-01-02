/**
 * Motion for a pixel map's columns: the grow on entrance, and the tweens from
 * one set of heights to the next on a data update or a legend toggle.
 *
 * Geometry, rewritten every frame, rather than a CSS transform on each face.
 * A transform could only scale a face about the ground line, and that is
 * wrong twice over: it squashes the lower arc of a circle's front face, which
 * has to keep its curve at any height, and one face path holds a whole row of
 * a region's columns, which with binned points stand at different heights and
 * do not scale together. Rewriting `d` was measured as cheap enough: under
 * 2 ms a frame for the 800 or so faces of a default world map.
 *
 * The driver knows nothing about shapes or the DOM. It interpolates a height
 * per dot and hands each frame to `paint`, which rebuilds the outlines and
 * writes them. What it does own is the clock, and the promise that however it
 * ends (the last frame, `settle`, or `destroy`) the final heights are painted
 * exactly once more with `done` set, so nothing is ever left standing halfway.
 *
 * @module renderers/ColumnMotion
 */

import { resolveEase } from '../utils/easing'

/** One run's heights, interpolated: see `series/Pixel`'s `ColumnHeights`. */
export type Heights = Map<string, Float64Array>

/** One run to move. */
export interface ColumnTween {
  key: string
  /** Where each dot starts. Null, or a length that does not match, starts from the ground. */
  from: Float64Array | null
  to: Float64Array
  /** When this run starts moving, in ms after the first frame. */
  delay: number
}

export class ColumnMotion {
  private tweens: ColumnTween[] = []
  private readonly heights: Heights = new Map()
  private duration = 0
  private total = 0
  private ease: (t: number) => number = (t) => t
  private paint: (heights: Heights, done: boolean) => void = () => {}
  private started = -1
  private frame: number | null = null
  private done = false

  private constructor() {}

  /**
   * Start moving, or return null when there is nothing to animate (no runs, no
   * duration, no frames to draw with). Null is a normal outcome: the caller
   * paints the final heights itself.
   *
   * The first frame is painted before this returns, so the reader never sees
   * the final heights for one frame before the motion starts from elsewhere.
   *
   * @param duration How long each run takes, in ms, once its delay has passed.
   * @param ease An easing name from `utils/easing`. Default `'cubicOut'`, the
   *   shape of something settling, which a column rising is.
   * @param paint Called with the heights of every run at each frame, and once
   *   more with `done` when the motion ends for any reason.
   */
  static run({
    tweens,
    duration,
    ease,
    paint,
  }: {
    tweens: ColumnTween[]
    duration: number
    ease?: string
    paint: (heights: Heights, done: boolean) => void
  }): ColumnMotion | null {
    if (!tweens.length || !(duration > 0) || typeof requestAnimationFrame !== 'function') {
      return null
    }
    const motion = new ColumnMotion()
    motion.tweens = tweens.map((t) => ({
      ...t,
      from: t.from && t.from.length === t.to.length ? t.from : null,
    }))
    motion.duration = duration
    motion.ease = resolveEase(ease, 'cubicOut')
    motion.paint = paint
    let latest = 0
    for (const tween of motion.tweens) {
      latest = Math.max(latest, tween.delay)
      motion.heights.set(tween.key, new Float64Array(tween.to.length))
    }
    motion.total = latest + duration
    motion.write(0)
    motion.frame = requestAnimationFrame(motion.step)
    return motion
  }

  /** Whether frames are still to come. */
  get running(): boolean {
    return !this.done
  }

  /**
   * The heights on screen now, by run: mid-motion, the current frame's. What a
   * motion that interrupts this one starts from, so a second update arriving
   * mid-tween carries on from where the columns are rather than jumping.
   */
  current(): Heights {
    return this.heights
  }

  /**
   * Jump to the final heights and stop: what an export needs, since a file
   * saved mid-grow would keep a frame no animation is left to finish.
   */
  settle(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }
    if (this.done) return
    this.done = true
    for (const tween of this.tweens) this.heights.set(tween.key, tween.to)
    this.paint(this.heights, true)
  }

  /** Stop without painting again: the caller is about to draw over it anyway. */
  stop(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }
    this.done = true
  }

  private step = (): void => {
    this.frame = null
    if (this.done) return
    // The clock is read here rather than taken from the frame's timestamp, so
    // a host that calls frames without one (a test, a polyfill) still moves.
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (this.started < 0) this.started = now
    const elapsed = now - this.started
    if (elapsed >= this.total) {
      this.settle()
      return
    }
    this.write(elapsed)
    this.frame = requestAnimationFrame(this.step)
  }

  /** Interpolate every run at `elapsed` ms and paint the frame. */
  private write(elapsed: number): void {
    for (const tween of this.tweens) {
      const t = Math.max(0, Math.min(1, (elapsed - tween.delay) / this.duration))
      const k = this.ease(t)
      const out = this.heights.get(tween.key)!
      const { from, to } = tween
      for (let i = 0; i < to.length; i++) {
        const a = from ? from[i] : 0
        out[i] = a + (to[i] - a) * k
      }
    }
    this.paint(this.heights, false)
  }
}
