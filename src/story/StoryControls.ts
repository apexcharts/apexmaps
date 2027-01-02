/**
 * Previous, next and play controls for a story.
 *
 * Modelled on the zoom controls, for the same reasons: HTML over the plot
 * rather than SVG, so they are real buttons (focusable, announced, activated by
 * Enter and Space without imitation) and none of it lands in an export; and
 * every pointer event stopped at the group, so a press on a button is never
 * also read as a pan or a double-click zoom on the geography underneath.
 *
 * The order is Play, Previous, the indicator, Next: a play control first, as
 * the carousel pattern puts it, so a reader who tabs in meets the way to stop
 * a moving story before anything else. The whole group is one tab stop for the
 * dots (a roving tabindex on the current one), and the arrow keys, Home and End
 * move through the scenes from anywhere inside it.
 *
 * Previous and Next at the ends are marked `aria-disabled` rather than
 * `disabled`. A disabled button drops focus to the page the moment it becomes
 * disabled, so a reader who pressed Next into the last scene would lose their
 * place; an `aria-disabled` one keeps focus and simply does nothing.
 *
 * Part of `apexmaps/story`: the DOM helpers come from the core through the
 * host (`dom`), so this bundle carries no copy of them.
 *
 * @module story/StoryControls
 */

import type { ResolvedLocale } from '../core/Locale'
import type { StoryKit } from '../modules/hosts'
import type { StoryControlsDriver } from './resolve'
import { fillTemplate } from './util'

/** What the controls show. */
export interface StoryControlsState {
  /** The target scene. */
  index: number
  count: number
  /** Each scene's accessible name, `Scene 2 of 7: India`. */
  names: readonly string[]
  /** Whether the ends wrap round. */
  loop: boolean
  /** Whether playback is wanted, which the play button offers to undo. */
  playing: boolean
}

export class StoryControls {
  readonly container: HTMLElement
  options: StoryControlsDriver
  /** Accessible names and tooltips, from `locale.story`. */
  labels: ResolvedLocale['story']

  private readonly _onGo: (index: number) => void
  private readonly _onPlay: (play: boolean) => void
  private readonly _dom: StoryKit
  private _root: HTMLElement | null = null
  private _play: HTMLButtonElement | null = null
  private _prev: HTMLButtonElement | null = null
  private _next: HTMLButtonElement | null = null
  private _indicator: HTMLElement | null = null
  private _dots: HTMLButtonElement[] = []
  private _state: StoryControlsState | null = null
  /** What the last build was for, so a render that changes nothing structural only retitles. */
  private _built = ''

  constructor({
    container,
    options,
    labels,
    dom,
    onGo,
    onPlay,
  }: {
    container: HTMLElement
    options: StoryControlsDriver
    labels: ResolvedLocale['story']
    /** The core's DOM helpers, from the host's kit. */
    dom: StoryKit
    /** Go to scene `index`. */
    onGo: (index: number) => void
    /** Start playback (true) or pause it (false). */
    onPlay: (play: boolean) => void
  }) {
    this.container = container
    this.options = options
    this.labels = labels
    this._dom = dom
    this._onGo = onGo
    this._onPlay = onPlay
  }

  /** The group, once built. */
  get element(): HTMLElement | null {
    return this._root
  }

  /**
   * Build the controls, or retitle and resync them. Labels are written on every
   * render rather than at build, so a locale changed by `updateOptions`
   * retitles the buttons without rebuilding them.
   */
  render(state: StoryControlsState): void {
    if (!this.options.show || state.count < 1) {
      this.destroy()
      return
    }
    const shape = `${this.options.play}|${this._indicatorKind(state)}|${state.count}`
    if (this._root && shape !== this._built) this.destroy()
    if (!this._root) this._build(state, shape)

    const root = this._root as HTMLElement
    root.setAttribute('class', `apexmaps-story apexmaps-story--${this.options.position}`)
    root.setAttribute('aria-label', this.labels.group)
    label(this._prev, this.labels.previous)
    label(this._next, this.labels.next)
    this._state = null
    this.sync(state)
  }

  /** Reflect the target scene and playback, cheaply enough to call on every change. */
  sync(state: StoryControlsState): void {
    if (!this._root) return
    const last = this._state
    this._state = state
    const { index, count, loop, playing } = state
    if (
      last &&
      last.index === index &&
      last.playing === playing &&
      last.loop === loop &&
      last.names.join('\n') === state.names.join('\n')
    ) {
      return
    }

    setDisabled(this._prev, !loop && index <= 0)
    setDisabled(this._next, !loop && index >= count - 1)
    if (this._play) {
      this._play.replaceChildren(playing ? pauseIcon(this._dom.svg) : playIcon(this._dom.svg))
      label(this._play, playing ? this.labels.pause : this.labels.play)
    }
    this._dots.forEach((dot, i) => {
      const current = i === index
      // One tab stop for the row: the current dot, which the arrows move on from.
      dot.tabIndex = current ? 0 : -1
      if (current) dot.setAttribute('aria-current', 'step')
      else dot.removeAttribute('aria-current')
      label(dot, state.names[i] ?? '')
    })
    if (this._indicator && !this._dots.length) {
      this._indicator.textContent = fillTemplate(this.labels.counter, {
        index: index + 1,
        count,
      })
    }
  }

  destroy(): void {
    this._dom.remove(this._root)
    this._root = null
    this._play = this._prev = this._next = null
    this._indicator = null
    this._dots = []
    this._state = null
    this._built = ''
  }

  private _indicatorKind(state: StoryControlsState): StoryControlsDriver['indicator'] {
    return this.options.indicator === 'dots' && state.count < 2 ? 'none' : this.options.indicator
  }

  private _build(state: StoryControlsState, shape: string): void {
    const { html, svg } = this._dom
    const root = html('div', { class: 'apexmaps-story', role: 'group' })
    // Furniture, not geography: whatever the pointer does here, the map beneath
    // must not also read it as a gesture.
    for (const type of ['pointerdown', 'dblclick', 'click'] as const) {
      root.addEventListener(type, (event) => event.stopPropagation())
    }
    root.addEventListener('keydown', (event) => this._handleKey(event))

    if (this.options.play) {
      this._play = this._button('apexmaps-story-play', playIcon(svg), () => {
        this._onPlay(!this._state?.playing)
      })
      root.appendChild(this._play)
    }
    this._prev = this._button('apexmaps-story-prev', chevron(svg, -1), () => this._step(-1))
    root.appendChild(this._prev)

    const kind = this._indicatorKind(state)
    if (kind === 'dots') {
      const row = html('div', { class: 'apexmaps-story-dots' })
      for (let i = 0; i < state.count; i++) {
        const dot = html('button', { type: 'button', class: 'apexmaps-story-dot' })
        dot.appendChild(html('span', { class: 'apexmaps-story-dot-mark', 'aria-hidden': 'true' }))
        dot.addEventListener('click', () => this._onGo(i))
        this._dots.push(dot)
        row.appendChild(dot)
      }
      this._indicator = row
      root.appendChild(row)
    } else if (kind === 'counter') {
      // Visible text, read where it sits; the announcement of the scene itself
      // goes through the map's live region, so this is no second one.
      this._indicator = html('span', { class: 'apexmaps-story-counter' })
      root.appendChild(this._indicator)
    }

    this._next = this._button('apexmaps-story-next', chevron(svg, 1), () => this._step(1))
    root.appendChild(this._next)
    this.container.appendChild(root)
    this._root = root
    this._built = shape
  }

  private _button(className: string, icon: SVGElement, onClick: () => void): HTMLButtonElement {
    const button = this._dom.html('button', {
      type: 'button',
      class: `apexmaps-story-button ${className}`,
    })
    button.appendChild(icon)
    button.addEventListener('click', onClick)
    return button
  }

  /** The scene `direction` steps from the target, or -1 past an end that does not wrap. */
  private _neighbour(direction: 1 | -1): number {
    const state = this._state
    if (!state || !state.count) return -1
    const index = state.index + direction
    if (index >= 0 && index < state.count) return index
    return state.loop ? (index + state.count) % state.count : -1
  }

  private _step(direction: 1 | -1): void {
    const index = this._neighbour(direction)
    if (index >= 0) this._onGo(index)
  }

  /**
   * Arrows, Home and End, from anywhere in the group. Only here: on the map
   * itself the arrows walk from feature to feature, and that stays theirs.
   */
  private _handleKey(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey || !this._state) return
    const { count } = this._state
    let index: number
    if (event.key === 'ArrowRight') index = this._neighbour(1)
    else if (event.key === 'ArrowLeft') index = this._neighbour(-1)
    else if (event.key === 'Home') index = 0
    else if (event.key === 'End') index = count - 1
    else return
    event.preventDefault()
    event.stopPropagation()
    if (index < 0 || index === this._state.index) return
    const onDot = this._dots.includes(event.target as HTMLButtonElement)
    this._onGo(index)
    // Focus follows the current dot, so the roving tab stop stays under the reader.
    if (onDot) this._dots[this._state.index]?.focus()
  }
}

/** The accessible name and the hover tooltip, which say the same thing. */
function label(button: HTMLElement | null, text: string): void {
  if (!button) return
  button.setAttribute('aria-label', text)
  button.setAttribute('title', text)
}

function setDisabled(button: HTMLButtonElement | null, disabled: boolean): void {
  if (!button) return
  if (disabled) button.setAttribute('aria-disabled', 'true')
  else button.removeAttribute('aria-disabled')
}

type Svg = StoryKit['svg']

/** Drawn rather than typed, like the zoom icons, so the host's font cannot reshape them. */
function icon(svg: Svg, children: (Element | null)[], filled = false): SVGElement {
  return svg(
    'svg',
    {
      viewBox: '0 0 16 16',
      width: 16,
      height: 16,
      'aria-hidden': 'true',
      focusable: 'false',
      fill: filled ? 'currentColor' : 'none',
      stroke: filled ? 'none' : 'currentColor',
      'stroke-width': 1.6,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    children,
  )
}

function chevron(svg: Svg, direction: 1 | -1): SVGElement {
  return icon(svg, [
    svg('path', { d: direction > 0 ? 'M6 3.5L10.5 8L6 12.5' : 'M10 3.5L5.5 8L10 12.5' }),
  ])
}

function playIcon(svg: Svg): SVGElement {
  return icon(svg, [svg('path', { d: 'M5 3.2v9.6L12.6 8z' })], true)
}

function pauseIcon(svg: Svg): SVGElement {
  return icon(
    svg,
    [
      svg('rect', { x: 4, y: 3.5, width: 2.6, height: 9, rx: 0.6 }),
      svg('rect', { x: 9.4, y: 3.5, width: 2.6, height: 9, rx: 0.6 }),
    ],
    true,
  )
}
