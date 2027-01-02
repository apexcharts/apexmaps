// @vitest-environment jsdom
/**
 * Story scenes on a tilted map, and scenes that bring height in or take it out.
 *
 * The tilt is part of the fit, read from the options (`geo.view.tilt`, or
 * `'auto'` tipping the map back when a pixel series has height), so a scene
 * that draws a pixel series with height tilts the map while it is on screen,
 * and the next scene without one lays it flat again. A scene's `view` carries
 * no tilt of its own: the camera moves over whatever ground the options tilt.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import ApexMaps from '../src/ApexMaps'
import type { PremiumFeature } from '../src/core/premium'
import type { ApexMapsOptions, Series, StoryOptions, StoryScene } from '../src/types'
import {
  ROWS,
  freshIds,
  idle,
  installFrames,
  registerLevels,
  storyOptions,
  uninstallFrames,
  until,
  type Ids,
} from './story-harness'

let ids: Ids
let maps: ApexMaps[] = []

const COLUMNS = {
  type: 'pixel',
  name: 'Columns',
  joinBy: { data: 'key' },
  data: ROWS,
  height: true,
} as unknown as Series

function scenes(): StoryScene[] {
  return [
    { id: 'flat' },
    { id: 'columns', series: [COLUMNS] },
    { id: 'flat-again', series: null },
    { id: 'zoomed', view: { center: [-24, 6], zoom: 2 } },
    { id: 'circles', layout: 'dorling', view: null },
  ]
}

function mount(options: ApexMapsOptions): ApexMaps {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const map = new ApexMaps(el, options)
  maps.push(map)
  return map
}

async function build(story: Partial<StoryOptions> = {}, extra: ApexMapsOptions = {}) {
  const map = mount(storyOptions(ids, { scenes: scenes(), ...story }, extra))
  await until(map.render())
  await idle()
  return map
}

const round = (n: number) => Math.round(n * 1e4) / 1e4
const view = (map: ApexMaps) => ({
  tilt: map.viewport.tilt,
  camera: {
    k: round(map.viewport.camera.k),
    x: round(map.viewport.camera.x),
    y: round(map.viewport.camera.y),
  },
})

const columns = (map: ApexMaps) => map.element.querySelectorAll('.apexmaps-column').length

beforeEach(() => {
  installFrames()
  ids = freshIds('storyElevation')
  registerLevels(ids)
})

afterEach(() => {
  for (const map of maps) map.destroy()
  for (const map of maps) map.element.remove()
  maps = []
  uninstallFrames()
})

describe('a story over height and tilt', () => {
  it('tilts the map for a scene whose series has height, and lays it flat after', async () => {
    const map = await build()
    expect(map.viewport.tilt).toBe(0)

    expect(await until(map.story!.goTo('columns'))).toBe(true)
    await idle()
    expect(map.viewport.tilt).toBeGreaterThan(0)
    const cold = await build({ initial: 'columns' })
    expect(view(map)).toEqual(view(cold))
    expect(columns(map)).toBeGreaterThan(0)
    expect(columns(map)).toBe(columns(cold))

    expect(await until(map.story!.goTo('flat-again'))).toBe(true)
    await idle()
    expect(map.viewport.tilt).toBe(0)
    expect(view(map)).toEqual(view(await build({ initial: 'flat-again' })))
  })

  it("lands a scene's view on a tilted map as a cold map opened on it does", async () => {
    const tilted = { geo: { map: ids.states, projection: 'equirectangular', view: { tilt: 30 } } }
    const map = await build({}, tilted as ApexMapsOptions)
    expect(map.viewport.tilt).toBe(30)

    expect(await until(map.story!.goTo('zoomed'))).toBe(true)
    await idle()
    const cold = await build({ initial: 'zoomed' }, tilted as ApexMapsOptions)
    expect(view(map)).toEqual(view(cold))
    const [lon, lat] = map.getView().center!
    expect(lon).toBeCloseTo(-24, 0)
    expect(lat).toBeCloseTo(6, 0)

    await until(map.resetView({ transition: 'jump' }))
    expect(map.viewport.camera.k).toBeCloseTo(1, 6)
    expect(map.viewport.tilt).toBe(30)
  })

  it('draws a Dorling scene on a tilted map, and returns to the boundaries', async () => {
    const tilted = { geo: { map: ids.states, projection: 'equirectangular', view: { tilt: 30 } } }
    const map = await build({}, tilted as ApexMapsOptions)
    expect(await until(map.story!.goTo('circles'))).toBe(true)
    await idle()
    expect((map.mapMeta?.layout as { kind?: string } | undefined)?.kind).toBe('dorling')
    expect(map.viewport.tilt).toBe(30)
    expect(await until(map.story!.goTo('flat'))).toBe(true)
    await idle()
    expect(map.mapMeta?.layout).toBeUndefined()
  })

  it('counts elevation and pixelMap from the first scene on', () => {
    const map = mount(storyOptions(ids, { scenes: scenes() }))
    const gates = (map as unknown as { _configPremium(): PremiumFeature[] })._configPremium()
    expect(gates).toContain('elevation')
    expect(gates).toContain('pixelMap')
  })

  it('does not count elevation for a story whose scenes never have height', () => {
    const map = mount(
      storyOptions(ids, {
        scenes: [{ id: 'a' }, { id: 'b', series: [{ ...COLUMNS, height: undefined }] as never }],
      }),
    )
    const gates = (map as unknown as { _configPremium(): PremiumFeature[] })._configPremium()
    expect(gates).toContain('pixelMap')
    expect(gates).not.toContain('elevation')
  })
})
