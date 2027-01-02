/**
 * Which features require a licence.
 *
 * A module of its own rather than a constant in `ApexMaps.ts`, for two reasons.
 * The browser bundle declares `output.exports: 'default'` so that
 * `window.ApexMaps` is the class itself, which means the entry module may export
 * nothing else, and the guard test needs to read this list at runtime to check it
 * against the live gates. Keeping the policy separate from the class satisfies
 * both, and it puts the pricing decision somewhere a reader can find it.
 *
 * The line is that a map answering a question is free, and a map that becomes an
 * application is licensed. So a choropleth, bubbles, spikes or markers on any map, with
 * tooltips, a legend, labels, zoom and pan, scales, export and accessibility, is
 * the free tier and renders clean. Depth of interaction (drilling into a level,
 * linking views, playing time), authoring on top of the map (annotations, routes),
 * summarising points, whether into clusters or a hexagonal lattice, cartography
 * beyond the built-in projections, texture in place of a flat fill (patterns,
 * imagery), drawing the geography as something other than itself (hex and
 * Dorling layouts), and a third dimension (marks standing off the map, as
 * columns in a tilted view or spikes standing off a globe) are the licensed
 * tier.
 *
 * `pixelMap` is priced with `gridLayout`: both keep the choropleth's data and
 * replace the way the geography is drawn, which is the line above.
 *
 * `elevation` is that third dimension. It is on whenever the options tip the
 * map back (`geo.view.tilt` above 0, including `'auto'`, which resolves to 35
 * when a pixel series has height), stand a pixel series' height off a globe,
 * or stand a spike series radially off one (`direction: 'radial'`). Pixel
 * columns therefore carry both `pixelMap` and `elevation`, which to a buyer on
 * one plan is one key. It is read from the options, never from what is in
 * view, so a globe turning a spike past the limb cannot bring the watermark
 * and take it away. A globe and a tile underlay refuse a tilt, so a tilt asked
 * of them resolves to 0 and is free.
 *
 * A spike series standing up the screen is free on any map, the globe
 * included: it is a point magnitude mark, which the line above already gives
 * away with bubbles, drawn flat on the screen. That is also why `'up'` is the
 * default everywhere: a radial default would put a watermark
 * on a free spike map the moment its projection was switched to a globe. The
 * globe itself stays free, as does any flat map seen from straight above.
 *
 * `tiles` is priced with imagery. Raster tiles under the map are what turns a
 * map into a street-level application, read against the streets past a zoom
 * threshold, and to a buyer they are the same category as the image fills
 * already on this list. The library hosts no tiles, so the gate is on the
 * layer that draws them: `viewChange` stays free, and a host that keeps its own
 * layer in step with it owes nothing.
 *
 * `hexbin` is priced with `clustering` rather than with the free point series:
 * both take raw points and hand back an aggregate the reader cannot get back to
 * the originals from, which is a step past drawing the points themselves.
 *
 * `gridLayout` prices the representation: drawing the regions as something
 * other than their own outlines, whichever way that is reached. A hex layout
 * from the curated tables, one a caller authors through `registerLayout`, and
 * a Dorling cartogram computed from whatever boundaries are loaded are all the
 * same thing to a reader, a cartogram in place of the map, so they are one
 * feature. The gate is on what is drawn, not on whose table or whose solver
 * produced it, which is also why `pixelMap` sits beside it. The name predates
 * the Dorling layout and stays, because renaming a licensed feature would
 * break the keys and the checks that already name it.
 *
 * A feature that ships as an opt-in module counts only when its module is
 * registered and draws it. A story's scenes are `story` (and their series and
 * layouts count towards the other gates) only once the story module runs them:
 * without it the map draws the page's own options, and a watermark for scenes
 * nobody sees would be a charge for nothing. `chart.context: 'story'`, the 1.x
 * alias from before the story engine, stays gated in the core as it shipped.
 * Likewise the marks under `elevation` count only once the elevation module
 * is registered: without it a pixel series' height is drawn flat, `'auto'`
 * resolves to no tilt, and a spike series is skipped, so nothing stands off
 * the map to charge for. A numeric tilt is the exception, because the core
 * draws it: it counts as `elevation` with or without the module. `pixelMap`
 * still counts for the flat dots, which the core draws too.
 *
 * One member of the free tier is there deliberately rather than by omission.
 * Accessibility is never gated: a watermark
 * over a screen-reader affordance is indefensible, and in some markets it
 * disqualifies the product from procurement.
 *
 * A name here is inert until a call site passes it to `_requirePremium`, and
 * `test/premium.test.ts` fails on any name with no live gate: `story` sat here
 * ungated from the first release, so the list is not evidence of anything on its
 * own. `morph`, `presentation`, `timePlayback` and `webgl` are named ahead of the
 * features themselves and are the exception that test knows about.
 *
 * `morph` there means map-to-chart morphing, which is not built. The layout
 * morph that ships today is a different feature and is not missing a gate: it
 * only runs on a layout toggle, so `gridLayout` has already answered for it.
 *
 * @module core/premium
 */

export const PREMIUM_FEATURES = [
  'annotations',
  'clustering',
  'customProjection',
  'drilldown',
  'elevation',
  'gridLayout',
  'hexbin',
  'imageFill',
  'linkGroup',
  'morph',
  'patternFill',
  'pixelMap',
  'presentation',
  'routes',
  'story',
  'tiles',
  'timePlayback',
  'webgl',
] as const

export type PremiumFeature = (typeof PREMIUM_FEATURES)[number]
