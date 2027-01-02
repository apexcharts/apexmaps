// @vitest-environment jsdom
/**
 * Height as an encoding, stage one: the tilted view and static pixel columns.
 *
 * Three layers, tested from the bottom up. The geometry of one column, held to
 * what a tilt about the horizontal axis can show. The viewport's tilt, which
 * every projected coordinate on the map goes through, so a round trip, the
 * path generator and the camera are each checked against the untilted ground.
 * And the series on a map: faces painted back to front and kept across an
 * update, answering the pointer as their region, fitting inside the plot,
 * shaded, described, and warning about what the reader cannot see.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { geoPath } from 'd3-geo'
import ApexMaps from '../src/ApexMaps'
import { dotTail } from '../src/geo/PixelGrid'
import { prismFaces as prismFacesWith } from '../src/elevation/prism'
import { columnShades as columnShadesWith } from '../src/elevation/shared'
import { elevationKit } from '../src/modules/kit'
import { Viewport } from '../src/geo/Viewport'
import { PixelSeries } from '../src/series/Pixel'
import { parseColor, rgbToOklab } from '../src/scales/Color'

const WORLD = JSON.parse(
  readFileSync(resolve(process.cwd(), 'geo/world-countries-110m.json'), 'utf8'),
)

const RAD = Math.PI / 180

/** The module's column outline, with the core's dot outline it is handed in the kit. */
const prismFaces = (
  shape: Parameters<typeof prismFacesWith>[0],
  half: number,
  height: number,
  cosT: number,
  precision: number,
) => prismFacesWith(shape, half, height, cosT, precision, dotTail)

/** The module's face colours, with the core's colour functions from the kit. */
const columnShades = (base: string, shading: number) =>
  columnShadesWith(base, shading, elevationKit)

/** Every vertex a path's commands reach, arcs by their end points. */
function vertices(d: string): [number, number][] {
  const out: [number, number][] = []
  let x = 0
  let y = 0
  let start: [number, number] = [0, 0]
  const re = /([MmLlHhVvAaZz])([^MmLlHhVvAaZz]*)/g
  for (const [, cmd, rest] of d.matchAll(re)) {
    const n = rest
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
    switch (cmd) {
      case 'M':
        ;[x, y] = [n[0], n[1]]
        start = [x, y]
        break
      case 'm':
        x += n[0]
        y += n[1]
        start = [x, y]
        break
      case 'l':
        x += n[0]
        y += n[1]
        break
      case 'h':
        x += n[0]
        break
      case 'v':
        y += n[0]
        break
      case 'a':
        x += n[5]
        y += n[6]
        break
      case 'z':
      case 'Z':
        ;[x, y] = start
        break
    }
    out.push([x, y])
  }
  return out
}

// --- one column ---------------------------------------------------------------

describe('prismFaces', () => {
  const cos35 = Math.cos(35 * RAD)

  it('shows one side for a square and a circle, two for a hexagon and a diamond', () => {
    const sides = (shape: 'square' | 'hexagon' | 'diamond' | 'circle') =>
      prismFaces(shape, 5, 20, cos35, 3).sides.map((s) => s.face)
    expect(sides('square')).toEqual(['front'])
    expect(sides('hexagon')).toEqual(['left', 'right'])
    expect(sides('diamond')).toEqual(['left', 'right'])
    expect(sides('circle')).toEqual(['front'])
  })

  it('is its top alone at zero height, and the top is the flat dot', () => {
    for (const shape of ['square', 'hexagon', 'diamond', 'circle'] as const) {
      const faces = prismFaces(shape, 5, 0, cos35, 3)
      expect(faces.sides, shape).toEqual([])
      expect(faces.top, shape).toEqual(dotTail(shape, 5, 3, cos35))
    }
  })

  it('lays a circle cap flat on the ground, as an ellipse r by r cos t', () => {
    const { top } = prismFaces('circle', 5, 12, cos35, 3)
    const ry = Math.round(5 * cos35 * 1000) / 1000
    expect(top.d).toBe(`a5,${ry} 0 1,0 10,0a5,${ry} 0 1,0 -10,0z`)
    // Raised by the drawn height, straight up the screen.
    expect(top.dy).toBeCloseTo(-12)
  })

  it('draws the height as given, whatever the tilt', () => {
    for (const tilt of [20, 35, 50]) {
      const { sides } = prismFaces('square', 5, 30, Math.cos(tilt * RAD), 3)
      const ys = vertices(`M0,0${sides[0].tail.d}`).map(([, y]) => y)
      expect(Math.max(...ys) - Math.min(...ys), `tilt ${tilt}`).toBeCloseTo(30)
    }
  })

  it('joins each side to the top along the top edge the reader sees', () => {
    // A hexagon's lower-left face starts where the lifted cap's lower-left
    // vertex is, and its lower-right face ends on the lifted lower-right vertex.
    const half = 5
    const faces = prismFaces('hexagon', half, 20, cos35, 6)
    const cap = vertices(`M${faces.top.dx},${faces.top.dy}${faces.top.d}`)
    const left = vertices(
      `M${faces.sides[0].tail.dx},${faces.sides[0].tail.dy}${faces.sides[0].tail.d}`,
    )
    const right = vertices(
      `M${faces.sides[1].tail.dx},${faces.sides[1].tail.dy}${faces.sides[1].tail.d}`,
    )
    const near = (p: [number, number], q: [number, number]) =>
      Math.abs(p[0] - q[0]) < 1e-3 && Math.abs(p[1] - q[1]) < 1e-3
    expect(cap.some((v) => near(v, left[0]))).toBe(true)
    expect(cap.some((v) => near(v, right[1]))).toBe(true)
  })

  it('leaves an untilted dot exactly as it was', () => {
    expect(dotTail('hexagon', 5, 3)).toEqual(dotTail('hexagon', 5, 3, 1))
    expect(dotTail('circle', 5, 2).d).toBe('a5,5 0 1,0 10,0a5,5 0 1,0 -10,0z')
  })
})

describe('columnShades', () => {
  const L = (c: string) => rgbToOklab(parseColor(c)!)[0]

  it('keeps the light and mid classes lit from the left, darker on the sides', () => {
    const { lit, shaded, rim } = columnShades('#6baed6', 0.3)
    expect(L(lit)).toBeLessThan(L('#6baed6'))
    expect(L(shaded)).toBeLessThan(L(lit))
    expect(L(rim)).toBeGreaterThan(L('#6baed6'))
  })

  it('lightens the sides of a dark class, where darker would not show', () => {
    const { lit, shaded } = columnShades('#08306b', 0.3)
    expect(L(shaded)).toBeGreaterThan(L('#08306b'))
    // The light still falls from the left.
    expect(L(lit)).toBeGreaterThan(L(shaded))
  })

  it('draws the sides in the top colour at zero shading', () => {
    const { lit, shaded } = columnShades('#6baed6', 0)
    expect(lit).toBe('#6baed6')
    expect(shaded).toBe('#6baed6')
  })
})

// --- the viewport -------------------------------------------------------------

describe('a tilted viewport', () => {
  const BRAZIL = WORLD.objects.countries.geometries.find(
    (g: { properties: { iso_a3: string } }) => g.properties.iso_a3 === 'BRA',
  )
  const box = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40, -20],
          [-40, 20],
          [40, 20],
          [40, -20],
          [-40, -20],
        ],
      ],
    },
  }

  function viewport(tilt: number, headroom = 0) {
    const v = new Viewport({ width: 800, height: 400 })
    v.setProjection('equalEarth')
    v.setTilt(tilt)
    v.fit(box, 16, headroom)
    return v
  }

  it('round-trips a place through project and invert', () => {
    const v = viewport(35)
    for (const place of [
      [0, 0],
      [-30, 15],
      [25, -18],
    ] as [number, number][]) {
      const back = v.invert(v.project(place)!)!
      expect(back[0]).toBeCloseTo(place[0], 6)
      expect(back[1]).toBeCloseTo(place[1], 6)
      const screen = v.lonLatToScreen(place)!
      const again = v.screenToLonLat(screen)!
      expect(again[1]).toBeCloseTo(place[1], 6)
    }
  })

  it('shortens the path vertically about the pivot and leaves x alone', () => {
    const v = viewport(35)
    const c = Math.cos(35 * RAD)
    const ground = geoPath(v.projection as never).bounds(box)
    const tilted = v.path!.bounds(box)
    expect(tilted[0][0]).toBeCloseTo(ground[0][0], 6)
    expect(tilted[1][0]).toBeCloseTo(ground[1][0], 6)
    expect(tilted[1][1] - tilted[0][1]).toBeCloseTo((ground[1][1] - ground[0][1]) * c, 6)
    // A projected point lands where the drawn outline puts it.
    const ground0 = v.groundProject([10, 5])!
    expect(v.project([10, 5])).toEqual(v.toTilted(ground0))
    expect(v.pathFor({ geometry: box.geometry })).toBe(v.path!(box.geometry))
  })

  it('keeps the camera a plain scale and translate', () => {
    const v = viewport(35)
    v.camera = { k: 2, x: 10, y: -5 }
    expect(v.worldToScreen([100, 50])).toEqual([210, 95])
    expect(v.screenToWorld([210, 95])).toEqual([100, 50])
  })

  it('centres the tilted ground and its headroom together in the plot', () => {
    const v = viewport(35, 60)
    const [[, top], [, bottom]] = v.worldBounds!
    const above = top - 16
    const below = 400 - 16 - bottom
    expect(above).toBeGreaterThanOrEqual(60 - 0.5)
    expect(above - 60).toBeCloseTo(below, 0)
  })

  it('draws an untilted viewport exactly as before', () => {
    const flat = viewport(0)
    const plain = new Viewport({ width: 800, height: 400 })
    plain.setProjection('equalEarth')
    plain.fit(box, 16)
    expect(flat.pathFor({ geometry: BRAZIL ? box.geometry : box.geometry })).toBe(
      plain.pathFor({ geometry: box.geometry }),
    )
    expect(flat.path).toBe(flat.groundPath)
  })

  it('clamps the tilt to 0..60', () => {
    const v = new Viewport({ width: 100, height: 100 })
    v.setTilt(80)
    expect(v.tilt).toBe(60)
    v.setTilt(-5)
    expect(v.tilt).toBe(0)
    v.setTilt(Number.NaN)
    expect(v.tilt).toBe(0)
  })
})

// --- on a map -------------------------------------------------------------------

let el: HTMLElement
let map: ApexMaps | null

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy()
  map = null
  el.remove()
  vi.unstubAllGlobals()
})

const DATA = [
  { iso_a3: 'USA', value: 10, people: 331 },
  { iso_a3: 'CAN', value: 90, people: 38 },
  { iso_a3: 'BRA', value: 20, people: 213 },
  { iso_a3: 'IND', value: 30, people: 1380 },
  { iso_a3: 'CHN', value: 45, people: 1402 },
  { iso_a3: 'AUS', value: 40, people: 25 },
  { iso_a3: 'RUS', value: 50, people: 144 },
  { iso_a3: 'NGA', value: 60, people: 206 },
]

async function draw(series: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  const { geo, ...rest } = options
  map = new ApexMaps(el, {
    chart: { width: 900, height: 460 },
    geo: { map: WORLD, ...((geo as object) ?? {}) },
    series: [{ type: 'pixel', joinBy: 'iso_a3', data: DATA, height: true, ...series }],
    ...rest,
  } as never)
  await map.render()
  return map
}

const faces = () => [...el.querySelectorAll<SVGPathElement>('path.apexmaps-column')]
const facesOf = (key: string) => faces().filter((f) => f.dataset.key === key)
const pixel = (key: string) =>
  el.querySelector<SVGPathElement>(`path.apexmaps-pixels[data-key="${key}"]`)
const series = () => map!.series[0] as PixelSeries
const dots = (path: Element | null) => (path?.getAttribute('d')?.match(/M/g) ?? []).length

describe('pixel columns', () => {
  it('tilts the map to 35 degrees when a pixel series has height', async () => {
    await draw()
    expect(map!.viewport.tilt).toBe(35)
    expect(faces().length).toBeGreaterThan(0)
  })

  it('stays flat without height, and honours an explicit tilt', async () => {
    await draw({ height: undefined })
    expect(map!.viewport.tilt).toBe(0)
    expect(faces()).toHaveLength(0)
    map!.destroy()
    await draw({}, { geo: { view: { tilt: 50 } } })
    expect(map!.viewport.tilt).toBe(50)
  })

  it('lays the dots flat on the tilted ground', async () => {
    await draw({ height: undefined }, { geo: { view: { tilt: 35 } } })
    // An ellipse, r by r cos 35.
    const arc = /a([\d.]+),([\d.]+) 0 1,0/.exec(pixel('BRA')!.getAttribute('d')!)!
    expect(Number(arc[1])).toBeGreaterThan(0)
    expect(Number(arc[2]) / Number(arc[1])).toBeCloseTo(Math.cos(35 * RAD), 2)
  })

  it('paints the faces back to front, in a layer after the region dots', async () => {
    await draw({ shape: 'hexagon' })
    const all = faces()
    const rows = all.map((f) => Number(f.dataset.row))
    for (let i = 1; i < rows.length; i++) expect(rows[i]).toBeGreaterThanOrEqual(rows[i - 1])
    const layer = all[0].parentElement!
    expect(layer.classList.contains('apexmaps-columns')).toBe(true)
    const group = layer.parentElement!
    expect(group.lastElementChild).toBe(layer)
    expect(group.querySelector('path.apexmaps-pixels')).not.toBeNull()
    // Within one row and region, the sides come before the top.
    const run = all.filter((f) => f.dataset.key === 'BRA' && f.dataset.row === all[0].dataset.row)
    if (run.length > 1) expect(run[run.length - 1].getAttribute('stroke')).not.toBeNull()
  })

  it('carries the region on every face, so the pointer names what it sees', async () => {
    await draw()
    for (const face of facesOf('BRA')) {
      expect(face.dataset.series).toBe('s0')
      expect(face.dataset.item).toBe(pixel('BRA')!.dataset.item)
    }
    const featureHover = vi.fn()
    map!.on('featureHover', featureHover)
    const top = facesOf('CAN').at(-1)!
    top.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(featureHover).toHaveBeenCalledTimes(1)
    expect((featureHover.mock.calls[0][0] as { key: string }).key).toBe('CAN')
  })

  it('holds the hover from a face to the outline of the same region', async () => {
    await draw()
    const featureHover = vi.fn()
    map!.on('featureHover', featureHover)
    const face = facesOf('BRA')[0]
    const outline = el.querySelector('path.apexmaps-feature-hit[data-key="BRA"]')!
    face.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    face.dispatchEvent(
      new window.PointerEvent('pointerout', { bubbles: true, relatedTarget: outline }),
    )
    outline.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, relatedTarget: face }),
    )
    expect(featureHover).toHaveBeenCalledTimes(1)
  })

  it("tints a hovered region's faces and puts them back", async () => {
    await draw()
    const face = facesOf('BRA')[0]
    const before = face.getAttribute('fill')
    face.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(face.getAttribute('fill')).not.toBe(before)
    expect(face.classList.contains('is-hovered')).toBe(true)
    face.dispatchEvent(new window.PointerEvent('pointerout', { bubbles: true, relatedTarget: el }))
    expect(face.getAttribute('fill')).toBe(before)
    expect(face.classList.contains('is-hovered')).toBe(false)
  })

  it('keeps every face, and the map, across a data update', async () => {
    await draw()
    const before = new Map(
      faces().map((f) => [`${f.dataset.row}:${f.dataset.key}:${f.getAttribute('d')?.length}`, f]),
    )
    const elements = new Set(faces())
    const translate = map!.viewport.projection!.translate()
    map!.updateSeries([
      {
        type: 'pixel',
        joinBy: 'iso_a3',
        height: true,
        data: DATA.map((d) => ({ ...d, value: d.value + 5 })),
      },
    ] as never)
    expect(map!.viewport.projection!.translate()).toEqual(translate)
    const after = faces()
    expect(after.length).toBe(elements.size)
    for (const face of after) expect(elements.has(face)).toBe(true)
    expect(before.size).toBeGreaterThan(0)
  })

  it('takes the columns down and levels the map when height goes', async () => {
    await draw()
    expect(faces().length).toBeGreaterThan(0)
    map!.updateSeries([{ type: 'pixel', joinBy: 'iso_a3', data: DATA }] as never)
    expect(faces()).toHaveLength(0)
    expect(map!.viewport.tilt).toBe(0)
    expect(el.querySelector('g.apexmaps-columns')).toBeNull()
  })

  it('fits the tallest back-row column inside the plot at the opening view', async () => {
    // Canada is in the back rows and the tallest; squares have only straight edges.
    await draw({ shape: 'square' })
    let top = Infinity
    for (const face of faces()) {
      for (const [, y] of vertices(face.getAttribute('d')!)) top = Math.min(top, y)
    }
    expect(map!.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
    expect(top).toBeGreaterThanOrEqual(0)
    // And the headroom is used rather than wasted: the tallest column reaches
    // within the padding of the top.
    expect(top).toBeLessThan(40)
  })

  it('measures the room for the columns again when the plot is resized', async () => {
    await draw({ shape: 'square' })
    await map!.updateOptions({ chart: { height: 300 } } as never)
    expect(map!.viewport.height).toBe(300)
    // The ceiling of the new plot, not the height the old one allowed.
    expect(series().elevation!.heightCap()).toBeLessThanOrEqual(0.15 * 300 + 1e-9)
    let top = Infinity
    for (const face of faces()) {
      for (const [, y] of vertices(face.getAttribute('d')!)) top = Math.min(top, y)
    }
    expect(top).toBeGreaterThanOrEqual(0)
  })

  it('steps the faces back with their region when something else is selected', async () => {
    await draw()
    map!.setSelection(['BRA'])
    expect(facesOf('BRA').every((f) => !f.classList.contains('is-muted'))).toBe(true)
    expect(facesOf('CAN').every((f) => f.classList.contains('is-muted'))).toBe(true)
    map!.clearSelection()
    expect(faces().some((f) => f.classList.contains('is-muted'))).toBe(false)
  })

  it('draws the automatic height at eight rows, between 24px and 15% of the plot', async () => {
    await draw()
    const cap = series().elevation!.heightCap()
    expect(cap).toBeGreaterThanOrEqual(24)
    expect(cap).toBeLessThanOrEqual(0.15 * 460 + 1e-9)
    // The tallest region stands at the cap.
    const can = map!.geo!.features.find((f) => f.key === 'CAN')!
    expect(series().elevation!.drawnHeightFor(can)).toBeCloseTo(cap, 6)
  })

  it('honours an explicit range and leaves that much room', async () => {
    await draw({ height: { range: [4, 50] } })
    expect(series().elevation!.heightCap()).toBe(50)
    const usa = map!.geo!.features.find((f) => f.key === 'USA')!
    // Linear from zero: 10 of 90 is a ninth of the way from 4 to 50.
    expect(series().elevation!.drawnHeightFor(usa)).toBeCloseTo(4 + (46 * 10) / 90, 6)
  })

  it('shares a total between its dots with per: dot', async () => {
    await draw({ height: { field: 'people', per: 'dot' } })
    for (const row of DATA) {
      const feature = map!.geo!.features.find((f) => f.key === row.iso_a3)!
      const share = series().elevation!.heightFor(feature)!
      expect(share * dots(pixel(row.iso_a3)), row.iso_a3).toBeCloseTo(row.people, 6)
    }
  })

  it('shades the sides and keeps the exact class colour on top', async () => {
    await draw({ shape: 'hexagon' })
    const bra = facesOf('BRA')
    const fill = pixel('BRA')!.getAttribute('fill')
    const tops = bra.filter((f) => f.getAttribute('stroke'))
    const sides = bra.filter((f) => !f.getAttribute('stroke'))
    expect(tops.length).toBeGreaterThan(0)
    for (const top of tops) expect(top.getAttribute('fill')).toBe(fill)
    for (const side of sides) expect(side.getAttribute('fill')).not.toBe(fill)
  })

  it('names the height in the tooltip when it is a measure of its own', async () => {
    await draw({ name: 'Index', height: { field: 'people', name: 'Population' } })
    facesOf('IND')[0].dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    const tip = el.querySelector('.apexmaps-tooltip')!.textContent!
    expect(tip).toContain('Population')
    expect(tip).toContain('1380')
  })

  it('leaves the tooltip alone when the height is the value itself', async () => {
    await draw({ name: 'Index' })
    facesOf('IND')[0].dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(el.querySelector('.apexmaps-tooltip-height')).toBeNull()
  })

  it('hands a tooltip formatter the height', async () => {
    const formatter = vi.fn(() => 'x')
    await draw({ height: { field: 'people' } }, { tooltip: { formatter } })
    facesOf('IND')[0].dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(formatter).toHaveBeenCalledWith(expect.objectContaining({ key: 'IND', height: 1380 }))
  })

  it("anchors a focused region's tooltip at the top of its raised columns", async () => {
    const anchorOf = () => {
      const india = map!.geo!.features.find((f) => f.key === 'IND')!
      const anchor = (
        map as unknown as {
          _featureAnchor: (s: unknown, f: unknown) => [number, number]
        }
      )._featureAnchor(series(), india)
      const ground = (
        map as unknown as { anchors: Map<number, { world: [number, number] }> }
      ).anchors.get(india.index)!.world
      return { rise: series().elevation!.drawnHeightFor(india), anchor, ground }
    }
    await draw({}, { tooltip: { followCursor: false } })
    let { rise, anchor, ground } = anchorOf()
    expect(rise).toBeGreaterThan(0)
    // The column's top, raised by the default six of the hover lift.
    expect(anchor[1]).toBeCloseTo(ground[1] - rise - 6, 6)
    map!.destroy()
    await draw({}, { tooltip: { followCursor: false }, states: { hover: { lift: 0 } } })
    ;({ rise, anchor, ground } = anchorOf())
    expect(anchor[1]).toBeCloseTo(ground[1] - rise, 6)
  })

  it('describes the height, and tabulates it when it is its own measure', async () => {
    await draw(
      { name: 'Index', height: { field: 'people', name: 'Population' } },
      { a11y: { dataTable: true } },
    )
    const desc = el.querySelector('svg desc')!.textContent!
    expect(desc).toMatch(/Height shows Population, from 25 to 1,402; tallest: China at 1,402/)
    const heads = [...el.querySelectorAll('table.apexmaps-data-table th[scope="col"]')].map(
      (th) => th.textContent,
    )
    expect(heads).toContain('Population')
    const india = [...el.querySelectorAll('table.apexmaps-data-table tr')].find(
      (tr) => tr.querySelector('th')?.textContent === 'India',
    )!
    expect(india.textContent).toContain('1380')
  })

  it('says nothing about a height that is drawn flat', async () => {
    await draw({ grid: 'screen' })
    expect(el.querySelector('svg desc')!.textContent).not.toMatch(/Height shows/)
  })

  it('exports the columns as vector paths', async () => {
    await draw()
    const svg = map!.getSvgString()
    const count = (svg.match(/class="apexmaps-column"/g) ?? []).length
    expect(count).toBe(faces().length)
  })

  it('stands on a composite projection, insets and all', async () => {
    const US = JSON.parse(readFileSync(resolve(process.cwd(), 'geo/us-states-10m.json'), 'utf8'))
    const names: string[] = US.objects.states.geometries.map(
      (g: { properties: { name: string } }) => g.properties.name,
    )
    map = new ApexMaps(el, {
      chart: { width: 900, height: 520 },
      geo: { map: US, projection: 'albersUsa' },
      series: [
        {
          type: 'pixel',
          joinBy: 'name',
          spacing: 1,
          height: true,
          data: names.map((name, i) => ({ name, value: 1 + (i % 9) })),
        },
      ],
    } as never)
    await map.render()
    expect(map.viewport.tilt).toBe(35)
    // Alaska and Hawaii, keyed by their FIPS codes, stand up in their insets.
    expect(facesOf('02').length).toBeGreaterThan(0)
    expect(facesOf('15').length).toBeGreaterThan(0)
    let top = Infinity
    for (const face of faces()) {
      for (const [, y] of vertices(face.getAttribute('d')!)) top = Math.min(top, y)
    }
    expect(top).toBeGreaterThanOrEqual(0)
    const back = map.viewport.invert(map.viewport.project([-100, 40])!)!
    expect(back[0]).toBeCloseTo(-100, 4)
    expect(back[1]).toBeCloseTo(40, 4)
  })
})

describe('where columns are not drawn', () => {
  it('refuses a tilt on a globe, says so, and stands the height off it as spikes', async () => {
    await draw({}, { geo: { projection: 'orthographic', view: { tilt: 30 } } })
    expect(map!.viewport.tilt).toBe(0)
    const warnings = map!.warnings.join('\n')
    expect(warnings).toMatch(/geo\.view\.tilt does not apply to a globe/)
    expect(warnings).not.toMatch(/height is not drawn on a globe/)
    // Radial spikes, never the faces of a column under a tilt.
    expect(faces().length).toBeGreaterThan(0)
    for (const face of faces()) expect(face.getAttribute('d')).not.toMatch(/[Aa]/)
  })

  it('refuses a tilt under tiles, and says so', async () => {
    await draw(
      { height: undefined },
      {
        geo: {
          projection: 'webMercator',
          view: { tilt: 30 },
          tiles: { url: 'https://t.test/{z}/{x}/{y}.png' },
        },
      },
    )
    expect(map!.viewport.tilt).toBe(0)
    expect(map!.warnings.join('\n')).toMatch(/geo\.view\.tilt is not available with geo\.tiles/)
  })

  it('clamps a tilt past 60 degrees, and says so', async () => {
    await draw({}, { geo: { view: { tilt: 75 } } })
    expect(map!.viewport.tilt).toBe(60)
    expect(map!.warnings.join('\n')).toMatch(/past 60 degrees/)
  })

  it('draws a screen grid flat, and says so', async () => {
    await draw({ grid: 'screen' })
    expect(map!.viewport.tilt).toBe(0)
    expect(faces()).toHaveLength(0)
    expect(map!.warnings.join('\n')).toMatch(/height is drawn flat on grid: 'screen'/)
  })

  it('draws height flat at a tilt of 0, and says the columns would be end on', async () => {
    await draw({}, { geo: { view: { tilt: 0 } } })
    expect(faces()).toHaveLength(0)
    expect(map!.warnings.join('\n')).toMatch(/seen end on/)
  })

  it('keeps the map when a height.range is taller than the plot, and says so', async () => {
    // Left alone, the room kept above the ground for a 2000px column ate the
    // whole plot and the fit shrank the ground to nothing: no dots, no faces,
    // and no warning.
    await draw({ height: { range: [0, 2000] } })
    expect(faces().length).toBeGreaterThan(0)
    expect(dots(pixel('BRA'))).toBeGreaterThan(0)
    expect(series().elevation!.heightCap()).toBeCloseTo(0.5 * 460, 6)
    let top = Infinity
    for (const face of faces()) {
      for (const [, y] of vertices(face.getAttribute('d')!)) top = Math.min(top, y)
    }
    expect(top).toBeGreaterThanOrEqual(0)
    expect(map!.warnings.join('\n')).toMatch(/height\.range 2000 is more than half the plot/)
  })

  it('does not warn about a range that fits', async () => {
    await draw({ height: { range: [0, 60] } })
    expect(series().elevation!.heightCap()).toBe(60)
    expect(map!.warnings.join('\n')).not.toMatch(/height\.range/)
  })
})

/** The box round every x,y pair an absolute path names, or round a dot path's vertices. */
function boundsOf(points: [number, number][]) {
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  return {
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
  }
}

function outlinePoints(d: string): [number, number][] {
  return [...d.matchAll(/(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ])
}

describe('a screen grid on a tilted map', () => {
  const screenData = DATA.map(({ iso_a3, value }) => ({ iso_a3, value }))

  it('lays its dots on the tilted ground, inside their outlines', async () => {
    // Sampled on the untilted ground and drawn there, Australia's dots fell
    // well below its tilted outline (y 270 to 360 against 254 to 326).
    await draw(
      { grid: 'screen', data: screenData, height: undefined },
      { geo: { view: { tilt: 45 } } },
    )
    expect(map!.viewport.tilt).toBe(45)
    const outline = el.querySelector('path.apexmaps-feature-hit[data-key="AUS"]')!
    const ground = boundsOf(outlinePoints(outline.getAttribute('d')!))
    const drawn = boundsOf(vertices(pixel('AUS')!.getAttribute('d')!))
    const slack = 6
    expect(drawn.y0).toBeGreaterThanOrEqual(ground.y0 - slack)
    expect(drawn.y1).toBeLessThanOrEqual(ground.y1 + slack)
    expect(drawn.x0).toBeGreaterThanOrEqual(ground.x0 - slack)
    expect(drawn.x1).toBeLessThanOrEqual(ground.x1 + slack)
  })

  it('squashes its dots onto the ground, as the geo grid does', async () => {
    await draw(
      { grid: 'screen', data: screenData, height: undefined },
      { geo: { view: { tilt: 45 } } },
    )
    const arc = /a([\d.]+),([\d.]+) 0 1,0/.exec(pixel('BRA')!.getAttribute('d')!)!
    expect(Number(arc[2]) / Number(arc[1])).toBeCloseTo(Math.cos(45 * RAD), 2)
  })

  it('shares the ground with a geo grid that tilted the map', async () => {
    map = new ApexMaps(el, {
      chart: { width: 900, height: 460 },
      geo: { map: WORLD },
      series: [
        { type: 'pixel', joinBy: 'iso_a3', data: DATA, height: true },
        { type: 'pixel', joinBy: 'iso_a3', grid: 'screen', data: screenData },
      ],
    } as never)
    await map.render()
    expect(map.viewport.tilt).toBe(35)
    const screenDots = el.querySelector('path.apexmaps-pixels[data-series="s1"][data-key="AUS"]')!
    const outline = el.querySelector('path.apexmaps-feature-hit[data-key="AUS"]')!
    const ground = boundsOf(outlinePoints(outline.getAttribute('d')!))
    const drawn = boundsOf(vertices(screenDots.getAttribute('d')!))
    expect(drawn.y0).toBeGreaterThanOrEqual(ground.y0 - 6)
    expect(drawn.y1).toBeLessThanOrEqual(ground.y1 + 6)
  })
})

describe('height advice', () => {
  const advice = () => series().advise().join('\n')

  it("warns about a 'sqrt' height", async () => {
    await draw({ height: { scale: 'sqrt' } })
    expect(advice()).toMatch(/'sqrt' scale/)
  })

  it('warns that negative heights are drawn flat', async () => {
    await draw({ data: DATA.map((d, i) => ({ ...d, value: i === 0 ? -5 : d.value })) })
    expect(advice()).toMatch(/1 region\(s\) have a negative height value and are drawn flat/)
    const usa = map!.geo!.features.find((f) => f.key === 'USA')!
    expect(series().elevation!.drawnHeightFor(usa)).toBe(0)
    expect(facesOf('USA')).toHaveLength(0)
  })

  it("warns about counts standing at their region's total", async () => {
    await draw({ data: DATA.map((d) => ({ ...d, value: d.people * 1000 })) })
    expect(advice()).toMatch(/height values look like raw counts/)
  })

  it('does not call a per-dot share a count', async () => {
    await draw({
      data: DATA.map((d) => ({ ...d, value: d.people * 1000 })),
      height: { per: 'dot' },
    })
    expect(advice()).not.toMatch(/height values look like raw counts/)
  })

  it('warns when a few tall columns flatten the rest', async () => {
    const data = WORLD.objects.countries.geometries.map(
      (g: { properties: { iso_a3: string } }, i: number) => ({
        iso_a3: g.properties.iso_a3,
        value: i === 0 ? 10000 : 1 + (i % 7),
      }),
    )
    await draw({ data })
    expect(advice()).toMatch(/nine in ten heights are under a tenth of the tallest/)
  })

  it('warns about a tallest column over a quarter of the plot', async () => {
    await draw({ height: { range: [0, 200] } })
    expect(advice()).toMatch(/the tallest column is 200px, over a quarter/)
  })

  it('notes that square columns read as flat bars', async () => {
    await draw({ shape: 'square' })
    expect(advice()).toMatch(/square columns show only their front face/)
  })

  it('names a region wholly hidden behind taller columns in front', async () => {
    const strip = (name: string, south: number, north: number) => ({
      type: 'Feature',
      properties: { name, iso_a3: name },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, south],
            [0, north],
            [12, north],
            [12, south],
            [0, south],
          ],
        ],
      },
    })
    map = new ApexMaps(el, {
      chart: { width: 600, height: 400 },
      geo: {
        map: {
          type: 'FeatureCollection',
          features: [strip('Back', 9.6, 10.4), strip('Front', 0, 9)],
        },
      },
      series: [
        {
          type: 'pixel',
          joinBy: 'iso_a3',
          shape: 'hexagon',
          spacing: 0.5,
          height: { range: [0, 120] },
          data: [
            { iso_a3: 'Back', value: 1 },
            { iso_a3: 'Front', value: 100 },
          ],
        },
      ],
    } as never)
    await map.render()
    expect(advice()).toMatch(
      /1 region\(s\) are wholly hidden behind taller columns in front of them \(Back\)/,
    )
    // Muting the tall class lays it flat, and the region behind it shows.
    const front = series().scale.classIndex(100)
    map.legend!.onToggle(front, true, 0)
    expect(advice()).not.toMatch(/wholly hidden/)
    // A region the reader muted is not reported as hidden: they switched it off.
    map.legend!.onToggle(front, false, 0)
    expect(advice()).toMatch(/wholly hidden/)
    map.legend!.onToggle(series().scale.classIndex(1), true, 0)
    expect(advice()).not.toMatch(/wholly hidden/)
  })

  it('does not nag an honest map about its scale or its shape', async () => {
    await draw({ shape: 'hexagon' })
    const notes = advice()
    expect(notes).not.toMatch(/sqrt|negative|raw counts|nine in ten|quarter|square/)
  })
})
