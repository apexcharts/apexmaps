/**
 * When playback holds and when it stops, following the carousel pattern.
 *
 * The dwell clock itself is the story's: it starts once a scene has landed, so
 * a long turn of the globe does not eat into reading time. This module only
 * listens to the page and tells the story what is going on:
 *
 * - a mouse or pen over the map holds playback while it stays there (over the
 *   controls it does not, so pressing Play does not hold what it starts);
 * - keyboard focus arriving in the map stops it, until the reader presses Play;
 * - a hidden tab holds it, and it resumes when the tab is shown again;
 * - so does a map scrolled mostly out of view;
 * - the reader asking for reduced motion stops it.
 *
 * A hold lets go by itself; a stop lasts until the next play. Content that
 * moves on its own is motion, which is also why playback never starts on its
 * own under reduced motion (the map decides that before it starts it).
 *
 * @module story/Autoplay
 */

import type { PlaybackReason } from './Story'

/** What the rules act on. */
export interface AutoplayHost {
  /** The map's container. */
  readonly element: HTMLElement
  hold(name: string, on: boolean, reason: PlaybackReason): void
  stop(reason: PlaybackReason): void
}

/** Focus this soon after a press came from the pointer, not the keyboard. */
const POINTER_FOCUS = 800
/** Less of the map than this in view holds playback. */
const IN_VIEW = 0.5

export class Autoplay {
  private readonly _host: AutoplayHost
  private readonly _abort = new AbortController()
  private _io: IntersectionObserver | null = null
  private _pressed = -Infinity

  constructor(host: AutoplayHost) {
    this._host = host
  }

  attach(): void {
    const { element } = this._host
    const { signal } = this._abort
    const doc = element.ownerDocument
    const view = doc.defaultView

    element.addEventListener(
      'pointerover',
      (event) => {
        if ((event as PointerEvent).pointerType === 'touch') return
        const onControls = (event.target as Element | null)?.closest?.('.apexmaps-story')
        this._hold('hover', !onControls, 'interaction')
      },
      { signal },
    )
    element.addEventListener('pointerleave', () => this._hold('hover', false, 'interaction'), {
      signal,
    })
    // A press focuses the button under it in most engines, and that is not the
    // keyboard arriving: pressing Pause must not first stop playback, only for
    // the press itself to start it again. In the capture phase, because the
    // controls stop a press from reaching the map beneath them.
    element.addEventListener('pointerdown', () => (this._pressed = now()), {
      signal,
      capture: true,
    })
    element.addEventListener(
      'focusin',
      () => {
        if (now() - this._pressed > POINTER_FOCUS) this._host.stop('interaction')
      },
      { signal },
    )

    const onVisibility = () => this._hold('hidden', doc.visibilityState === 'hidden', 'hidden')
    doc.addEventListener('visibilitychange', onVisibility, { signal })
    onVisibility()

    if (typeof IntersectionObserver !== 'undefined') {
      this._io = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return
          // Less than half of the map in view, unless what is in view already
          // fills half the window: a map taller than two screens never shows
          // half of itself, and is plainly being looked at all the same.
          const root = entry.rootBounds?.height ?? view?.innerHeight ?? 0
          const shown = entry.intersectionRect.height
          const out = entry.intersectionRatio < IN_VIEW && !(root && shown >= root * IN_VIEW)
          this._hold('offscreen', out, 'hidden')
        },
        { threshold: [0, 0.25, IN_VIEW, 0.75, 1] },
      )
      this._io.observe(element)
    }

    const motion = view?.matchMedia?.('(prefers-reduced-motion: reduce)')
    motion?.addEventListener?.(
      'change',
      (event) => {
        if ((event as MediaQueryListEvent).matches) this._host.stop('reducedMotion')
      },
      { signal },
    )
  }

  /**
   * Stop listening. The holds stay with the story: rules rebuilt for new
   * options take them over as they are, and a story that no longer plays on
   * its own clears them itself, so neither reports a change that did not
   * happen.
   */
  destroy(): void {
    this._abort.abort()
    this._io?.disconnect()
    this._io = null
  }

  private _hold(name: string, on: boolean, reason: PlaybackReason): void {
    this._host.hold(name, on, reason)
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}
