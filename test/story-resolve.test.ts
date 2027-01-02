/**
 * Story scenes resolved into complete states: the inheritance rules, the
 * resets on a level change, the series pointers, and every warning the
 * resolver can give. Pure, so it runs without a DOM.
 */
import { describe, it, expect } from 'vitest'

import { resolveStory, viewProblem, DEFAULT_DWELL } from '../src/story/resolve'
import type { StoryBase } from '../src/story/resolve'

const BASE: StoryBase = {
  layout: null,
  annotationIds: new Set(['note-a', 'note-b', 'static']),
  generatedIds: new Set(['point-3']),
  drilldown: true,
  layoutAvailable: (layout) => layout === 'hex',
}

const resolve = (story: unknown, base: Partial<StoryBase> = {}) =>
  resolveStory(story, { ...BASE, ...base })

describe('inheritance', () => {
  const q4 = [{ type: 'choropleth' as const, name: 'Q4', data: [] }]
  const story = {
    scenes: [
      {
        id: 'a',
        view: { center: [10, 20], zoom: 2 },
        selection: ['TX', 'CA'],
        annotations: ['note-a'],
      },
      { id: 'b', series: q4 },
      { id: 'c', drillPath: ['CA'] },
      { id: 'd', view: { fit: ['06037'] }, selection: ['06037'] },
      { id: 'e', drillPath: [], view: null, annotations: null, series: null },
      { id: 'f', layout: 'hex' },
      { id: 'g', layout: null, selection: null },
    ],
  }
  const { states, warnings } = resolve(story)

  it('carries every field a scene leaves out from the scene before', () => {
    expect(warnings).toEqual([])
    expect(states[1].view).toEqual({ center: [10, 20], zoom: 2 })
    expect(states[1].selection).toEqual(['CA', 'TX'])
    expect(states[1].annotations).toEqual(['note-a'])
    expect(states[2].series).toBe(q4)
  })

  it('starts the view and the selection afresh on a new level', () => {
    expect(states[2].drillPath).toEqual(['CA'])
    expect(states[2].view).toBeNull()
    expect(states[2].selection).toEqual([])
    // What is not tied to a level carries on.
    expect(states[2].annotations).toEqual(['note-a'])
    expect(states[3].view).toEqual({ fit: ['06037'] })
    expect(states[3].selection).toEqual(['06037'])
  })

  it('returns to what the options describe for null', () => {
    expect(states[4].drillPath).toEqual([])
    expect(states[4].view).toBeNull()
    expect(states[4].annotations).toEqual([])
    expect(states[4].series).toBeNull()
    expect(states[4].seriesFrom).toBe(-1)
    expect(states[6].layout).toBeNull()
    expect(states[6].selection).toEqual([])
  })

  it('points each scene at the scene whose series it draws', () => {
    expect(states.map((s) => s.seriesFrom)).toEqual([-1, 1, 1, 1, -1, -1, -1])
  })

  it('keys a level by its layout and trail', () => {
    expect(states.map((s) => s.levelKey)).toEqual(['|', '|', '|CA', '|CA', '|', 'hex|', '|'])
    expect(states[5].effectiveLayout).toBe('hex')
  })

  it('resolves layout words against the configured layout', () => {
    const hex = resolve(
      { scenes: [{ id: 'a' }, { id: 'b', layout: 'none' }, { id: 'c', layout: null }] },
      { layout: 'hex' },
    ).states
    expect(hex.map((s) => [s.layout, s.effectiveLayout, s.levelKey])).toEqual([
      [null, 'hex', 'hex|'],
      ['none', null, '|'],
      [null, 'hex', 'hex|'],
    ])
    // A layout change is a level change, so the view starts afresh.
    const reset = resolve({
      scenes: [
        { id: 'a', view: { rotate: [10, 0] } },
        { id: 'b', layout: 'hex' },
      ],
    }).states
    expect(reset[1].view).toBeNull()
  })

  it('never inherits how a scene is arrived at', () => {
    const { states } = resolve({
      transition: 'ease',
      duration: 500,
      scenes: [
        {
          id: 'a',
          label: 'A',
          description: 'About A',
          transition: 'jump',
          duration: 100,
          ease: 'linear',
          dwell: 900,
        },
        { id: 'b' },
      ],
    })
    expect(states[0]).toMatchObject({
      label: 'A',
      transition: 'jump',
      duration: 100,
      ease: 'linear',
      dwell: 900,
    })
    expect(states[1]).toMatchObject({ transition: 'ease', duration: 500 })
    expect(states[1].label).toBeUndefined()
    expect(states[1].description).toBeUndefined()
    expect(states[1].ease).toBeUndefined()
    expect(states[1].dwell).toBeUndefined()
  })

  it('owns every annotation a scene names, and no other', () => {
    expect([...resolve(story).owned]).toEqual(['note-a'])
  })

  it('resolves the same states from the scenes after a JSON round trip', () => {
    const again = resolve(JSON.parse(JSON.stringify(story))).states
    const plain = (list: typeof states) => list.map(({ scene: _scene, ...rest }) => rest)
    expect(plain(again)).toEqual(plain(states))
  })

  it('opens on the scene `initial` names, by id or index', () => {
    expect(resolve({ ...story, initial: 'd' }).initial).toBe(3)
    expect(resolve({ ...story, initial: 2 }).initial).toBe(2)
    expect(resolve(story).initial).toBe(0)
  })

  it('reads the dwell and the loop', () => {
    expect(resolve(story).dwell).toBe(DEFAULT_DWELL)
    const played = resolve({ ...story, autoplay: { enabled: false, dwell: 300 }, loop: true })
    expect(played.dwell).toBe(300)
    expect(played.loop).toBe(true)
  })
})

describe('warnings', () => {
  const warn = (story: unknown, base: Partial<StoryBase> = {}) => resolve(story, base).warnings

  it('turns off a story with no scenes, and says so only when something else was set', () => {
    expect(resolve(undefined).states).toEqual([])
    expect(warn({ scenes: [] })).toEqual([])
    expect(warn({ scenes: [], transition: 'ease' })).toEqual(['story has no scenes, so it is off.'])
    expect(warn({ scenes: 'a' })).toEqual(['story.scenes is not a list, so the story is off.'])
    expect(warn(7)).toEqual(['story is not an object, so it is off.'])
  })

  it('names a scene with no id, and points out a repeated one', () => {
    const { states, warnings } = resolve({ scenes: [{}, { id: 'x' }, { id: 'x' }] })
    expect(states[0].id).toBe('scene-0')
    expect(warnings).toEqual([
      expect.stringContaining('story scene 0 has no id, so it is called "scene-0"'),
      expect.stringContaining('story scene 2 repeats the id "x"'),
    ])
  })

  it('catches unknown keys, with the likely one meant', () => {
    expect(
      warn({ scenes: [{ id: 'a', select: ['TX'], time: 2020, colour: 'red' }], speed: 2 }),
    ).toEqual([
      'story.speed is not a story option, so it does nothing.',
      'story scene "a": select is not a scene key. Did you mean selection?',
      'story scene "a": time is not built yet, so it does nothing.',
      'story scene "a": colour is not a scene key, so it does nothing.',
    ])
  })

  it('refuses a view that is not absolute, and keeps the view it would have had', () => {
    const { states, warnings } = resolve({
      scenes: [
        { id: 'a', view: { center: [1, 2] } },
        { id: 'b', view: { zoom: 3 } },
        { id: 'c', view: { fit: 'data', center: [1, 2] } },
        { id: 'd', view: { fit: [] } },
        { id: 'e', view: { fit: [1, 2, 3] } },
        { id: 'f', view: { center: [1, Infinity] } },
        { id: 'g', view: { fit: 'data', zoom: 2 } },
        { id: 'h', view: { center: [0, 0], padding: 10 } },
      ],
    })
    expect(states[1].view).toEqual({ center: [1, 2] })
    expect(states[5].view).toEqual({ center: [1, 2] })
    expect(warnings).toEqual([
      expect.stringContaining('"b": the view sets a zoom with nothing to zoom on'),
      expect.stringContaining('"c": the view sets both fit and center'),
      expect.stringContaining('"d": the view has an empty fit list'),
      expect.stringContaining('"e": the view has fit [1,2,3]'),
      expect.stringContaining('"f": the view has center'),
      'story scene "g": zoom is ignored in a view with a fit, which decides its own zoom.',
      'story scene "h": padding is ignored in a view without a fit.',
    ])
  })

  it('accepts the three view shapes', () => {
    expect(viewProblem({ fit: 'world' })).toBeNull()
    expect(viewProblem({ fit: [-10, -5, 10, 5] })).toBeNull()
    expect(viewProblem({ fit: ['CA', 'TX'] })).toBeNull()
    expect(viewProblem({ center: [0, 0], zoom: 2, rotate: [0, 0, 10] })).toBeNull()
    expect(viewProblem({ rotate: [10, 20], zoom: 1.5 })).toBeNull()
    expect(viewProblem({ rotate: [10] })).toContain('is not [lambda, phi]')
    expect(viewProblem({ rotate: [0, 0], zoom: -1 })).toContain('not a positive number')
    expect(viewProblem({})).toBe('needs one of fit, center or rotate')
  })

  it('warns about a trail with no drilldown to follow', () => {
    expect(warn({ scenes: [{ id: 'a', drillPath: ['CA'] }] }, { drilldown: false })).toEqual([
      'story scene "a": drillPath is set, but no series declares a drilldown, so it stays at the top level.',
    ])
    // A scene's own series can bring the drilldown.
    expect(
      warn(
        {
          scenes: [
            {
              id: 'a',
              drillPath: ['CA'],
              series: [{ type: 'choropleth', drilldown: { map: 'x' } }],
            },
          ],
        },
        { drilldown: false },
      ),
    ).toEqual([])
    expect(warn({ scenes: [{ id: 'a', drillPath: 'CA' }] })).toEqual([
      'story scene "a": drillPath is not a list of keys, so it keeps the previous trail.',
    ])
  })

  it('warns about annotations it cannot find, and about generated ids', () => {
    expect(warn({ scenes: [{ id: 'a', annotations: ['note-a', 'nope', 'point-3'] }] })).toEqual([
      'story annotation "nope" matches no annotation, so nothing shows for it.',
      'story annotation "point-3" only matches a generated id. Give the annotation an id of its own: generated ids move when annotations are added.',
    ])
  })

  it('warns about a layout the map does not have, and keeps the previous one', () => {
    const { states, warnings } = resolve({
      scenes: [
        { id: 'a', layout: 'hex' },
        { id: 'b', layout: 'square' },
        { id: 'c', layout: 7 },
      ],
    })
    expect(states[1].layout).toBe('hex')
    expect(states[2].layout).toBe('hex')
    expect(warnings).toEqual([
      'story scene "b": no "square" layout exists for this map, so it keeps the previous layout.',
      'story scene "c": layout 7 is not a layout name or options, so it keeps the previous layout.',
    ])
  })

  it('warns about values of the wrong kind', () => {
    expect(
      warn({
        transition: 'slide',
        scenes: [
          {
            id: 'a',
            selection: 'TX',
            series: 'q4',
            annotations: 'note-a',
            duration: -1,
            ease: 'bounce',
            dwell: 0,
            label: 4,
          },
        ],
      }),
    ).toEqual([
      "story: transition \"slide\" is not 'fly', 'ease' or 'jump', so it is ignored.",
      'story scene "a": series is not a list of series, so it keeps the previous series.',
      'story scene "a": selection is not a list of keys, so it keeps the previous selection.',
      'story scene "a": annotations is not a list of ids, so it keeps the previous ones.',
      'story scene "a": label is not text, so it is ignored.',
      'story scene "a": dwell 0 is not a positive number of ms.',
      'story scene "a": duration -1 is not a number of ms, so it is ignored.',
      'story scene "a": ease "bounce" is not an easing name, so it is ignored.',
    ])
  })

  it('warns about an `initial` that names no scene', () => {
    const { initial, warnings } = resolve({ scenes: [{ id: 'a' }], initial: 'b' })
    expect(initial).toBe(0)
    expect(warnings).toEqual(['story.initial "b" names no scene, so the story opens on the first.'])
    expect(warn({ scenes: [{ id: 'a' }], initial: 3 })).toHaveLength(1)
  })

  it('says what scroll leaves out, and warns about nothing the drivers build', () => {
    const drivers = resolve({
      scenes: [{ id: 'a' }],
      scroll: '.step',
      autoplay: true,
      loop: true,
      controls: true,
      deepLink: true,
    })
    expect(drivers.warnings).toEqual([
      'story.autoplay and story.loop are ignored in a scroll story, where the page scroll leads.',
    ])
    expect(drivers.loop).toBe(false)
    expect(drivers.drivers.autoplay).toBe(false)
    expect(warn({ scenes: [{ id: 'a' }], autoplay: { dwell: 3000 } })).toEqual([])
    expect(warn({ scenes: [{ id: 'a' }], autoplay: false, controls: false })).toEqual([])
  })
})

describe('drivers', () => {
  const drivers = (story: Record<string, unknown>) =>
    resolve({ scenes: [{ id: 'a' }, { id: 'b' }], ...story })

  it('has none without a story, and off-by-default controls in the empty resolution', () => {
    expect(resolve(undefined).drivers).toEqual({
      scroll: null,
      controls: { show: false, position: 'bottom', indicator: 'none', play: false },
      autoplay: false,
      deepLink: null,
    })
  })

  it('reads scroll as a selector or an object, with the line in the middle and the scroller found', () => {
    expect(drivers({ scroll: '.step' }).drivers.scroll).toEqual({
      steps: '.step',
      line: { fraction: 0.5 },
      container: 'auto',
    })
    expect(
      drivers({ scroll: { steps: ' .s ', line: 0.6, container: '#reader' } }).drivers.scroll,
    ).toEqual({ steps: '.s', line: { fraction: 0.6 }, container: '#reader' })
    expect(drivers({ scroll: { steps: '.s', line: '120px' } }).drivers.scroll?.line).toEqual({
      px: 120,
    })
  })

  it('falls back to the middle for a line it cannot read, and says so', () => {
    for (const line of [1.5, -0.1, '40%', 'middle', Number.NaN]) {
      const { drivers: d, warnings } = drivers({ scroll: { steps: '.s', line } })
      expect(d.scroll?.line).toEqual({ fraction: 0.5 })
      expect(warnings).toEqual([expect.stringContaining('story.scroll.line')])
    }
  })

  it('turns scroll off, with a warning, when it names no steps', () => {
    for (const scroll of ['', { steps: 3 }, { line: 0.5 }, 7]) {
      const { drivers: d, warnings } = drivers({ scroll })
      expect(d.scroll).toBeNull()
      expect(warnings).toEqual([expect.stringContaining('story.scroll needs a steps selector')])
    }
    expect(drivers({ scroll: { steps: '.s', container: 4 } }).warnings).toEqual([
      expect.stringContaining('story.scroll.container 4'),
    ])
  })

  it('shows the controls in a story the reader steps through, and not in a scroll story', () => {
    expect(drivers({}).drivers.controls).toEqual({
      show: true,
      position: 'bottom',
      indicator: 'dots',
      play: false,
    })
    expect(drivers({ scroll: '.s' }).drivers.controls.show).toBe(false)
    expect(drivers({ scroll: '.s', controls: true }).drivers.controls.show).toBe(true)
    expect(drivers({ controls: false }).drivers.controls.show).toBe(false)
    expect(drivers({ controls: { show: 'auto' } }).drivers.controls.show).toBe(true)
  })

  it('keeps the controls on while the story plays on its own, and warns when they are turned off', () => {
    const on = drivers({ autoplay: true, controls: { show: 'auto' } })
    expect(on.drivers.autoplay).toBe(true)
    expect(on.drivers.controls).toMatchObject({ show: true, play: true })
    expect(on.warnings).toEqual([])
    const off = drivers({ autoplay: { dwell: 2000 }, controls: false })
    expect(off.drivers.controls.show).toBe(false)
    expect(off.warnings).toEqual([expect.stringContaining('no way to pause it')])
    // Timed but not started on its own: no play button unless asked for.
    const manual = drivers({ autoplay: { enabled: false, dwell: 2000 } })
    expect(manual.drivers.autoplay).toBe(false)
    expect(manual.drivers.controls.play).toBe(false)
    expect(drivers({ controls: { play: true } }).drivers.controls.play).toBe(true)
  })

  it('counts a long story instead of drawing a dot per scene', () => {
    const scenes = Array.from({ length: 13 }, (_, i) => ({ id: `s${i}` }))
    expect(resolve({ scenes }).drivers.controls.indicator).toBe('counter')
    expect(resolve({ scenes: scenes.slice(0, 12) }).drivers.controls.indicator).toBe('dots')
    expect(resolve({ scenes, controls: { indicator: 'dots' } }).drivers.controls.indicator).toBe(
      'dots',
    )
  })

  it('warns about a position, an indicator or a show it cannot use', () => {
    const { drivers: d, warnings } = drivers({
      controls: { position: 'middle', indicator: 'bars', show: 'yes', play: 'no' },
    })
    expect(d.controls).toEqual({ show: true, position: 'bottom', indicator: 'dots', play: false })
    expect(warnings).toEqual([
      expect.stringContaining('story.controls.show "yes"'),
      expect.stringContaining('story.controls.position "middle"'),
      expect.stringContaining('story.controls.indicator "bars"'),
      expect.stringContaining('story.controls.play "no"'),
    ])
  })

  it('names the deep-link parameter', () => {
    expect(drivers({ deepLink: true }).drivers.deepLink).toBe('scene')
    expect(drivers({ deepLink: 'chapter' }).drivers.deepLink).toBe('chapter')
    expect(drivers({ deepLink: false }).drivers.deepLink).toBeNull()
    const bad = drivers({ deepLink: 12 })
    expect(bad.drivers.deepLink).toBeNull()
    expect(bad.warnings).toEqual([expect.stringContaining('story.deepLink 12')])
  })
})
