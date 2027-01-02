// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MODULE_SLOT } from '../src/modules/contract'
import { resetModules } from '../src/modules/registry'

/**
 * The module entries under SSR: importing them, the self-registering script
 * builds included, touches no DOM and writes nothing but the one slot. In this
 * environment there is no `document` or `window`, so any access would throw.
 */
describe('module entries without a DOM', () => {
  it('import without a side effect, and the script builds write only the slot', async () => {
    resetModules()
    const before = new Set(Object.keys(globalThis))
    const { story } = await import('../src/story')
    const { elevation } = await import('../src/elevation')
    expect((globalThis as Record<string, unknown>)[MODULE_SLOT]).toBeUndefined()

    await import('../src/story.global')
    await import('../src/elevation.global')
    const added = Object.keys(globalThis).filter((key) => !before.has(key))
    expect(added).toEqual([MODULE_SLOT])
    expect((globalThis as Record<string, any>)[MODULE_SLOT]).toEqual({
      story: [story],
      elevation: [elevation],
    })
    expect(typeof document).toBe('undefined')
  })

  it('builds map.story in the constructor with no DOM, and renders nothing', async () => {
    resetModules()
    const { default: ApexMaps } = await import('../src/ApexMaps')
    const { story } = await import('../src/story')
    ApexMaps.use(story)
    const map = new ApexMaps({} as HTMLElement, {
      geo: { map: { type: 'FeatureCollection', features: [] } as never },
      story: { scenes: [{ id: 'a' }, { id: 'b' }], initial: 'b' },
    })
    expect(map.story).not.toBeNull()
    expect(map.story!.index).toBe(1)
    await expect(map.render()).resolves.toBe(map)
    expect(typeof document).toBe('undefined')
    resetModules()
  })
})
