/**
 * Scoring gate for the Dorling cartogram solver in `src/geo/Dorling.ts`.
 *
 * A circle packing is wrong in ways no unit test sees. Every circle can be
 * placed, nothing can overlap, the output can be identical on every run, and
 * Connecticut can still have walked to the far side of Rhode Island. So the
 * solver is run on three real maps with real-sized values and scored, and the
 * score is the review, in the way `check:layout` reviews the hex layouts.
 *
 * **What fails, and what is only reported.** A layout with two circles
 * overlapping, one that ran out of passes before it converged, or one that
 * comes out different on a second run is broken, and fails this. Distance from
 * the seed and order flips are the price of packing at all (the smallest
 * circle has to go somewhere), so they are printed for comparison between
 * versions rather than held to a threshold. Time is printed and never gated:
 * it measures the machine as much as the code.
 *
 * The pipeline is the one the map runs: project and fit the boundaries into a
 * 960 by 600 plot with 16 px padding, take the fitted box as the frame, seed
 * each region at the projected centroid of its largest part, and hand that to
 * `dorlingPlane` and `buildDorling` with their defaults. Distances are reported
 * in plot pixels.
 *
 * - **Overlap:** pairs closer than the sum of their radii, and closer than the
 *   radii plus the gap less the solver's tolerance.
 * - **Shift:** distance from seed to circle centre, mean and worst, also in
 *   radii of the circle that moved.
 * - **Order flips:** pairs whose seeds sit in the same 15 px band and more than
 *   10 px apart across it, whose order across it reversed.
 * - **Warm start:** the same map after a deterministic change of up to 10% in
 *   every value, solved from the previous layout and from scratch, with the
 *   number of circles that moved more than 2 px and the furthest move.
 *
 * Usage: `npm run check:dorling` (`--only states|world|counties`)
 */

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { rollup } from 'rollup'
import babel from '@rollup/plugin-babel'
import nodeResolve from '@rollup/plugin-node-resolve'

const require = createRequire(import.meta.url)
const { feature: topoFeature } = require('topojson-client')
const { geoPath, geoAlbersUsa, geoEqualEarth } = require('d3-geo')

const ROOT = resolve(import.meta.dirname, '..')
const GEO_DIR = join(ROOT, 'geo')
const W = 960
const H = 600
const PAD = 16

/* ----------------------------------------------------------- the solver */

/**
 * The solver straight from source, bundled in memory by the plugins the build
 * uses. Scoring `dist/` would score whatever was built last, and the solver is
 * not a public export of the bundle anyway.
 */
async function loadSolver() {
  const bundle = await rollup({
    input: join(ROOT, 'src', 'geo', 'Dorling.ts'),
    plugins: [
      nodeResolve({ extensions: ['.ts', '.js'] }),
      babel({
        babelHelpers: 'bundled',
        extensions: ['.ts', '.js'],
        presets: [['@babel/preset-typescript', { allowDeclareFields: true }]],
      }),
    ],
  })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const code = Buffer.from(output[0].code).toString('base64')
  return import(`data:text/javascript;base64,${code}`)
}

/* ---------------------------------------------------------- the values */

/** 2023 Census estimates, millions, rounded. */
// prettier-ignore
const STATE_POP = {
  AL: 5.11, AK: 0.733, AZ: 7.43, AR: 3.07, CA: 38.97, CO: 5.88, CT: 3.62, DE: 1.03, DC: 0.679,
  FL: 22.61, GA: 11.03, HI: 1.44, ID: 1.96, IL: 12.55, IN: 6.86, IA: 3.21, KS: 2.94, KY: 4.53,
  LA: 4.57, ME: 1.4, MD: 6.18, MA: 7.0, MI: 10.04, MN: 5.74, MS: 2.94, MO: 6.2, MT: 1.13, NE: 1.98,
  NV: 3.19, NH: 1.4, NJ: 9.29, NM: 2.11, NY: 19.57, NC: 10.84, ND: 0.783, OH: 11.79, OK: 4.05,
  OR: 4.23, PA: 12.96, RI: 1.1, SC: 5.37, SD: 0.919, TN: 7.13, TX: 30.5, UT: 3.42, VT: 0.647,
  VA: 8.72, WA: 7.81, WV: 1.77, WI: 5.91, WY: 0.584, PR: 3.2, GU: 0.17, VI: 0.1, AS: 0.045,
  MP: 0.05,
}

/** The largest counties, millions, rounded. The rest share what is left of their state. */
// prettier-ignore
const BIG_COUNTIES = {
  '06037': 9.7, 17031: 5.1, 48201: 4.8, '04013': 4.6, '06073': 3.3, '06059': 3.1, 12086: 2.7,
  36047: 2.6, 48113: 2.6, '06065': 2.5, 36081: 2.3, 53033: 2.3, 32003: 2.3, '06071': 2.2,
  48439: 2.2, 48029: 2.1, 12011: 1.9, '06085': 1.9, 26163: 1.8, '06001': 1.6, 36061: 1.6,
  42101: 1.6, 25017: 1.6, '06067': 1.6, 12099: 1.5, 36103: 1.5, 12057: 1.5, 39049: 1.3, 12095: 1.4,
  27053: 1.3, 36005: 1.4, 36059: 1.4, 48453: 1.3, 39035: 1.2, 37119: 1.1, 49035: 1.2, 24031: 1.05,
  51059: 1.1,
}

/** Recent estimates, millions, rounded. Countries not listed get a small made-up value. */
// prettier-ignore
const WORLD_POP = {
  CHN: 1410, IND: 1430, USA: 335, IDN: 278, PAK: 240, NGA: 224, BRA: 216, BGD: 173, RUS: 144,
  MEX: 128, ETH: 127, JPN: 124, PHL: 117, EGY: 113, COD: 102, VNM: 99, IRN: 89, TUR: 85, DEU: 84,
  THA: 72, GBR: 68, FRA: 68, TZA: 67, ZAF: 60, ITA: 59, KEN: 55, MMR: 54, COL: 52, KOR: 52,
  UGA: 48, SDN: 48, ESP: 48, ARG: 46, DZA: 46, IRQ: 45, AFG: 42, POL: 37, CAN: 39, MAR: 37,
  SAU: 36, UKR: 37, AGO: 37, UZB: 35, YEM: 34, PER: 34, MYS: 34, GHA: 34, MOZ: 34, NPL: 30,
  VEN: 28, MDG: 30, CIV: 28, CMR: 28, AUS: 26.6, PRK: 26, NER: 27, TWN: 23.9, LKA: 22, BFA: 23,
  MLI: 23, CHL: 19.6, ROU: 19, KAZ: 19.6, MWI: 20.9, ZMB: 20.6, SYR: 23, ECU: 18, NLD: 17.9,
  SEN: 17.8, GTM: 18, TCD: 18, SOM: 18, ZWE: 16.7, KHM: 16.9, SSD: 11, RWA: 14, GIN: 14, BDI: 13,
  BEN: 13.7, BOL: 12.4, TUN: 12.5, HTI: 11.7, BEL: 11.7, CUB: 11.2, JOR: 11.3, GRC: 10.4,
  DOM: 11.3, CZE: 10.8, SWE: 10.5, PRT: 10.3, AZE: 10.1, HUN: 9.6, TJK: 10.1, ARE: 9.5, BLR: 9.2,
  HND: 10.6, ISR: 9.8, PNG: 10.3, AUT: 9.1, CHE: 8.8, SLE: 8.8, TGO: 9.1, LAO: 7.6, PRY: 6.9,
  LBY: 6.9, SRB: 6.6, SLV: 6.3, NIC: 7, KGZ: 7, BGR: 6.4, TKM: 6.5, DNK: 5.9, CAF: 5.7, FIN: 5.5,
  SVK: 5.4, NOR: 5.5, PSE: 5.4, LBN: 5.4, CRI: 5.2, NZL: 5.2, IRL: 5.2, COG: 6.1, LBR: 5.4,
  OMN: 4.6, MRT: 4.9, PAN: 4.5, KWT: 4.3, HRV: 3.9, GEO: 3.7, ERI: 3.7, URY: 3.4, MNG: 3.4,
  BIH: 3.2, ARM: 2.8, ALB: 2.7, LTU: 2.8, JAM: 2.8, QAT: 2.7, MDA: 2.5, NAM: 2.6, GMB: 2.8,
  BWA: 2.7, GAB: 2.4, LSO: 2.3, SVN: 2.1, MKD: 1.8, LVA: 1.9, GNB: 2.2, GNQ: 1.7, TTO: 1.5,
  EST: 1.37, SWZ: 1.2, TLS: 1.4, CYP: 1.3, FJI: 0.94, DJI: 1.1, GUY: 0.81, BTN: 0.78, SLB: 0.74,
  MNE: 0.62, LUX: 0.66, SUR: 0.62, BLZ: 0.41, ISL: 0.39, BRN: 0.45, VUT: 0.33, BHS: 0.41,
  NCL: 0.29, ESH: 0.6, ATF: 0.0003, ATA: 0.004, FLK: 0.0037, GRL: 0.056, PRI: 3.2,
}

/** A seeded generator (mulberry32), so every run scores the same values. */
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gauss(rand) {
  const u = Math.max(rand(), 1e-12)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())
}

/**
 * County values with a realistic spread: the big counties at their real size,
 * the rest of each state's population spread log-normally across its other
 * counties. Made up, but shaped like the real thing, which is what matters for
 * how crowded the packing gets.
 */
function countyValues(features) {
  const byState = new Map()
  for (const f of features) {
    const state = f.properties.state_abbr
    if (!byState.has(state)) byState.set(state, [])
    byState.get(state).push(f.properties.fips)
  }
  const out = new Map()
  for (const [state, list] of byState) {
    const total = (STATE_POP[state] ?? 1) * 1e6
    let anchored = 0
    const free = []
    for (const fips of list) {
      if (BIG_COUNTIES[fips]) {
        out.set(fips, BIG_COUNTIES[fips] * 1e6)
        anchored += BIG_COUNTIES[fips] * 1e6
      } else free.push(fips)
    }
    const rand = rng(state.charCodeAt(0) * 256 + state.charCodeAt(1))
    const weights = free.map(() => Math.exp(1.25 * gauss(rand)))
    const sum = weights.reduce((a, b) => a + b, 0)
    const rest = Math.max(total - anchored, total * 0.15)
    free.forEach((fips, i) => out.set(fips, Math.max(60, (rest * weights[i]) / sum)))
  }
  return (key) => out.get(key)
}

/* -------------------------------------------------------------- the maps */

function load(file) {
  const topology = JSON.parse(readFileSync(join(GEO_DIR, file), 'utf8'))
  return topoFeature(topology, topology.objects[Object.keys(topology.objects)[0]]).features
}

/** The largest part by projected area, as the map's label anchor picks it. */
function mainPart(path, geometry) {
  if (geometry?.type !== 'MultiPolygon' || geometry.coordinates.length < 2) return geometry
  let best = geometry
  let bestArea = 0
  for (const coordinates of geometry.coordinates) {
    const part = { type: 'Polygon', coordinates }
    const area = path.area(part)
    if (area > bestArea) {
      bestArea = area
      best = part
    }
  }
  return best
}

const MAPS = {
  states: () => ({
    features: load('us-states-10m.json'),
    key: (f) => f.properties.abbr,
    projection: geoAlbersUsa(),
    value: (key) => STATE_POP[key] * 1e6,
  }),
  world: () => {
    const rand = rng(7)
    return {
      features: load('world-countries-110m.json'),
      key: (f) =>
        f.properties.iso_a3 && f.properties.iso_a3 !== '-99'
          ? f.properties.iso_a3
          : f.properties.name,
      projection: geoEqualEarth(),
      value: (key) => (WORLD_POP[key] ?? 1 + 5 * rand()) * 1e6,
    }
  },
  counties: () => {
    const features = load('us-counties-10m.json')
    return {
      features,
      key: (f) => f.properties.fips,
      projection: geoAlbersUsa(),
      value: countyValues(features),
    }
  },
}

/** Seeds, frame and values for one map, as the map itself would compute them. */
function prepare(name) {
  const spec = MAPS[name]()
  const { projection } = spec
  // Fitted to what the projection can draw: albersUsa has no place for the
  // territories, and the geography view leaves them out too.
  const probe = geoPath(projection)
  const drawable = spec.features.filter((f) => Number.isFinite(probe.bounds(f)[0][0]))
  projection.fitExtent(
    [
      [PAD, PAD],
      [W - PAD, H - PAD],
    ],
    { type: 'FeatureCollection', features: drawable },
  )
  const path = geoPath(projection)
  const [[x0, y0], [x1, y1]] = path.bounds({ type: 'FeatureCollection', features: drawable })
  const seeds = spec.features.map((f) => {
    const [x, y] = path.centroid(mainPart(path, f.geometry))
    return { x, y, area: path.area(f) }
  })
  const keys = spec.features.map(spec.key)
  return {
    name,
    keys,
    frame: [x0, y0, x1, y1],
    seeds,
    regions: spec.features.map((f, i) => ({ key: keys[i], properties: f.properties })),
    values: keys.map((key) => spec.value(key)),
  }
}

/* --------------------------------------------------------------- scoring */

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

/** Overlap between every pair, sweeping along x so a county map stays quick. */
function overlaps(x, y, r, gap) {
  const n = r.length
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => x[a] - r[a] - (x[b] - r[b]))
  let pairs = 0
  let worst = 0
  for (let a = 0; a < n; a++) {
    const i = order[a]
    for (let b = a + 1; b < n; b++) {
      const j = order[b]
      if (x[j] - r[j] > x[i] + r[i] + gap) break
      const overlap = r[i] + r[j] + gap - Math.hypot(x[j] - x[i], y[j] - y[i])
      if (overlap > 1e-9) {
        pairs++
        if (overlap > worst) worst = overlap
      }
    }
  }
  return { pairs, worst }
}

function orderFlips(sx, sy, x, y, scale) {
  const band = 15 * scale
  const apart = 10 * scale
  let h = 0
  let hFlips = 0
  let v = 0
  let vFlips = 0
  for (let i = 0; i < sx.length; i++) {
    for (let j = i + 1; j < sx.length; j++) {
      const dx = sx[j] - sx[i]
      const dy = sy[j] - sy[i]
      if (Math.abs(dy) < band && Math.abs(dx) > apart) {
        h++
        if (Math.sign(x[j] - x[i]) !== Math.sign(dx)) hFlips++
      }
      if (Math.abs(dx) < band && Math.abs(dy) > apart) {
        v++
        if (Math.sign(y[j] - y[i]) !== Math.sign(dy)) vFlips++
      }
    }
  }
  return `${hFlips}/${h} across, ${vFlips}/${v} down`
}

function movedBetween(a, b, s) {
  let count = 0
  let furthest = 0
  for (let i = 0; i < a.x.length; i++) {
    const d = Math.hypot(a.x[i] - b.x[i], a.y[i] - b.y[i]) / s
    if (d > 2) count++
    if (d > furthest) furthest = d
  }
  return `${count} moved > 2 px, furthest ${furthest.toFixed(1)} px`
}

const problems = []
const note = (m) => problems.push(m)

const D = await loadSolver()
const only = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1]
  : null
const names = Object.keys(MAPS).filter((name) => !only || name === only)

for (const name of names) {
  const map = prepare(name)
  const plane = D.dorlingPlane(map.seeds, map.frame)
  const { s } = plane
  const n = plane.placed.length
  const input = { regions: map.regions, plane, values: map.values }

  let started = performance.now()
  const cold = D.buildDorling(input)
  const firstCall = performance.now() - started
  const runs = n > 1000 ? 9 : 31
  const times = []
  for (let k = 0; k < runs; k++) {
    started = performance.now()
    D.buildDorling(input)
    times.push(performance.now() - started)
  }

  const { x, y, r, passes, rMax } = cold.solution
  const gap = D.dorlingGap(n) * s
  const touching = overlaps(x, y, r, 0)
  const beyond = overlaps(x, y, r, gap / 2)
  let sum = 0
  let sumR = 0
  let worst = 0
  let worstR = 0
  let worstKey = ''
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(x[i] - plane.sx[i], y[i] - plane.sy[i])
    sum += d
    sumR += d / r[i]
    if (d > worst) {
      worst = d
      worstKey = map.keys[plane.placed[i]]
    }
    worstR = Math.max(worstR, d / r[i])
  }
  const floor = D.DORLING_FLOOR_PX * s
  const atFloor = r.filter((radius) => radius <= floor + 1e-9).length

  console.log(
    `\n  ${name}  (${n} circles, ${cold.unplaced.length} unplaced, fill ${D.dorlingFill(n)})`,
  )
  console.log(
    `    time       ${median(times).toFixed(2)} ms median, ${firstCall.toFixed(1)} ms first call, ${passes} passes`,
  )
  console.log(
    `    overlap    ${touching.pairs} pair(s) touching, ${beyond.pairs} inside the gap by more than its tolerance`,
  )
  console.log(
    `    shift      mean ${(sum / n / s).toFixed(1)} px (${(sumR / n).toFixed(2)} r), ` +
      `max ${(worst / s).toFixed(1)} px at ${worstKey} (${worstR.toFixed(1)} r)`,
  )
  console.log(`    order      ${orderFlips(plane.sx, plane.sy, x, y, s)} flipped`)
  console.log(
    `    radii      max ${(rMax / s).toFixed(1)} px, median ${(median(r) / s).toFixed(2)} px, ` +
      `${atFloor} at the ${D.DORLING_FLOOR_PX} px floor`,
  )

  if (touching.pairs) note(`${name}: ${touching.pairs} pair(s) of circles overlap`)
  if (beyond.pairs) {
    note(
      `${name}: ${beyond.pairs} pair(s) sit closer than the gap allows (worst ${beyond.worst.toFixed(2)})`,
    )
  }
  // The solver stops early only once the worst overlap is within tolerance, so
  // an overlap above it means the pass budget ran out first.
  if (cold.solution.overlap > gap / 2) {
    note(`${name}: ran out of passes (${passes}) before it converged`)
  }

  const again = D.buildDorling(input).solution
  if (!again.x.every((v, i) => v === x[i]) || !again.y.every((v, i) => v === y[i])) {
    note(`${name}: a second solve of the same input came out different`)
  }

  // Warm start: each value moved by up to 10%, deterministically.
  const rand = rng(97)
  const changed = map.values.map((v) => (v == null ? v : v * (0.9 + 0.2 * rand())))
  const rMaxFrozen = { ...input, values: changed, rMax }
  started = performance.now()
  const warm = D.buildDorling({ ...rMaxFrozen, from: cold.solution }).solution
  const warmMs = performance.now() - started
  started = performance.now()
  const fresh = D.buildDorling(rMaxFrozen).solution
  const freshMs = performance.now() - started
  console.log(
    `    warm       ${warmMs.toFixed(2)} ms, ${warm.passes} passes, ${movedBetween(cold.solution, warm, s)}`,
  )
  console.log(
    `    cold again ${freshMs.toFixed(2)} ms, ${fresh.passes} passes, ${movedBetween(cold.solution, fresh, s)}`,
  )
  // Both re-solves have to be as clean as the first. The warm one matters most,
  // because it is the one the map runs on every data update, and it is the one
  // that used to stop with pairs still inside the gap.
  for (const [label, solution] of [
    ['a warm start', warm],
    ['a cold re-solve', fresh],
  ]) {
    const after = overlaps(solution.x, solution.y, solution.r, gap / 2)
    if (after.pairs) {
      note(`${name}: ${after.pairs} pair(s) closer than the gap allows after ${label}`)
    }
    if (solution.overlap > gap / 2) {
      note(`${name}: ${label} ran out of passes (${solution.passes}) before it converged`)
    }
  }
}

console.log('')
if (problems.length) {
  for (const p of problems) console.error(`  problem  ${p}`)
  console.error(`\n  ${problems.length} problem(s).\n`)
  process.exit(1)
}
console.log(`  ${names.length} map(s) packed without overlap, converged and deterministic.\n`)
