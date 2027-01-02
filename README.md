# ApexMaps

Interactive geographic data visualization and storytelling for the ApexCharts ecosystem.

> **Status: stable since 1.0.0.** Written in TypeScript, and the public API follows semantic
> versioning: breaking changes wait for a major. The engine, seven series (choropleth, pixel,
> bubble, marker, hexbin, arc, line), hex tile and Dorling cartogram layouts and the morph between them, projections, joins,
> scales, pattern and image fills, legend, tooltip, labels, annotations, camera, geometry registry,
> drilldown, clustering, selection, accessibility layer, raster tile underlay and story scenes are
> shipped and tested. The story scene schema is provisional in 1.x: it may still change in a minor
> release.

```js
import ApexMaps from 'apexmaps'

const map = new ApexMaps(document.querySelector('#map'), {
  geo: { map: 'world/countries@110m' },
  series: [
    {
      name: 'Unemployment rate',
      joinBy: ['iso_a3', 'code'],
      data: [{ code: 'FRA', value: 7.3 }, { code: 'DEU', value: 5.7 }],
    },
  ],
})

await map.render()
```

That is the whole example. No geometry to find, host or parse, and no projection, palette,
classification, legend, label or tooltip configuration: the defaults are meant to be publishable.

## What works today

| Area | Detail |
|---|---|
| Series | `choropleth`, `pixel` (a choropleth drawn as a lattice of dots, squares, hexagons or diamonds, fixed to the ground or to the screen)&nbsp;†, `bubble` (proportional symbols), `spike` (a value as a spike's length, standing up the screen or radially off a globe&nbsp;†; with pixel `height` columns, the opt-in [`apexmaps/elevation`](#opt-in-modules) module), `marker` (seven shapes, categorical colour, clustering&nbsp;†), `hexbin` (point density on a hexagonal lattice, count/sum/mean/min/max, refining with the zoom)&nbsp;†, `arc` (great-circle connections, travelling `flow` beads)&nbsp;†, `line` (routes through given vertices)&nbsp;†, plus an automatic basemap whenever no feature series is present |
| Projections | 13 core projections with aliases (`equalEarth` default, `webMercator`, `epsg:3857`, `albersUsa`, `orthographic`, conics, azimuthals), spec objects with `rotate` / `parallels` / `clipAngle`, and `ApexMaps.registerProjection()`&nbsp;† for the rest of `d3-geo-projection` |
| Geometry | 26 built-in packs: world countries and land, US states and counties, EU NUTS 0-3, and admin-1 for 15 more countries. Lazy, one request per pack, provenance and attribution attached |
| Layouts | `layout: 'hex'` redraws a region set as a hex tile map (honeycomb, tilegram): one equal cell per region, keyed the way the boundary pack is keyed, so the same data and the same `joinBy` serve both. Toggling it **morphs**, region by region, so the reader can see which cell is which place. Seven ship (US states, Australia, Canada, Germany, Brazil, Japan, Europe), each scored against its boundary pack by `npm run check:layout`; `ApexMaps.registerLayout()` takes your own&nbsp;†. `layout: 'dorling'` draws any region set as a Dorling cartogram: one circle per region, its area proportional to a value, packed without overlap as near the region as it fits, computed from whatever boundaries are loaded, so it needs no table and works on every pack, registered or inline geometry. New data solves again from where the circles are and morphs there, and each drilldown level is a cartogram of its own&nbsp;† |
| Tiles | `geo.tiles`&nbsp;†: a `{z}/{x}/{y}` raster underlay on `webMercator`, off until you name a provider. It pans and zooms in the same transform as the geometry, keeps the old level on screen until the new one loads, can start from a `minZoom`, and hands every request to your own hook for keys, headers or a proxy. A free `viewChange` event carries the visible bounds and web-map zoom for hosts that draw their own |
| Data | GeoJSON, TopoJSON, bare geometry, feature arrays; automatic winding repair; join-key auto-detection |
| Joins | Explicit `joinBy`, mismatch diagnostics with suggestions, FIPS leading-zero repair, opt-in `fuzzyJoin` |
| Scales | quantile, equal interval, Jenks, threshold, linear, log, sqrt, ordinal; OkLab-sampled ramps; 17 palettes; automatic diverging selection; square-root size scales with nested-circle legends |
| Fills | Flat colour, or eight pattern tiles with automatic ink contrast and patterned legend swatches&nbsp;†, or an image per region clipped to its outline&nbsp;† |
| Interaction | Anchored wheel zoom, inertial pan, pinch, double-click zoom, on-screen zoom controls, versor globe dragging on `orthographic`, hover states, click and box selection with dimming, cross-map linked selection&nbsp;†, legend class muting, drilldown with automatic parent detection and a breadcrumb&nbsp;† |
| Camera | `flyTo` (Van Wijk zoom-and-pan path), `easeTo`, `jumpTo`, `fitBounds`, `frameFeature`, `resetView`, interruptible and retargeting, each resolving whether it landed; `setView` for an absolute view (features, a box, the data or the world, a place at a zoom, or an exact rotation) that lands the same from anywhere; on azimuthal projections a move to a place turns the sphere (quaternion slerp) instead of panning |
| Story | `story`&nbsp;†: a list of scenes, each a whole map state (view, drill trail, layout, series, selection, which annotations show), stepped by the page's scroll, by controls on the map, by PageUp and PageDown, by autoplay or through `map.story`. Latest wins: a fling past five steps or a reversal mid drill lands exactly on the scene last asked for, and reduced motion lands the same scene as a cut. A deep link keeps the scene in the URL. The scene schema is provisional in 1.x. Ships as the opt-in [`apexmaps/story`](#opt-in-modules) module |
| Components | Classed, gradient and nested-circle legends with a hover marker that tracks the pointer along the bar, HTML tooltips with edge flipping, collision-avoiding labels that take light or dark text from the region under them (or from the halo you set), editorial annotations&nbsp;† |
| Accessibility | ARIA roles, auto-generated description, roving-tabindex keyboard navigation, live-region announcements that name and format each area the way the default tooltip does, through `tooltip.valueFormatter` (or as `a11y.announcementFormatter` writes them), optional data table, `prefers-reduced-motion`, and every string the map writes itself (zoom buttons, story controls, breadcrumb, table headings, announcements) translatable through `locale` |
| Platform | TypeScript source with a discriminated `Series` union, ESM / UMD / IIFE builds, emitted declarations, SSR-safe import, a 118 kB gzipped core, and scenes (14 kB) and columns and spikes (15 kB) as [opt-in modules](#opt-in-modules) that a page without them never downloads |
| Frameworks | [`react-apexmaps`](wrappers/react), [`vue-apexmaps`](wrappers/vue) and [`ngx-apexmaps`](wrappers/angular), typed against this package's own options |

† Licensed feature. It works without a key so you can evaluate it, with a watermark on the map. See
[Licensing](#licensing) for the whole list and the reasoning.

**Where the detail lives.** Every option carries its reasoning in its own JSDoc, so it shows on hover
in an editor. [`examples/`](examples) is one runnable demo per feature, and each page carries the
longer notes on why the feature behaves the way it does rather than the obvious way.

## Opt-in modules

Story scenes and the third dimension (pixel columns and spikes) ship as separate entry points, so a
page that draws neither does not download them. Register each module once, at start-up, before the
maps that use it:

| Module | Adds | ESM and CJS | Script tag |
|---|---|---|---|
| `apexmaps/story` | Story scenes (`story`) and `map.story` | `import { story } from 'apexmaps/story'` | `dist/apexmaps.story.min.js` |
| `apexmaps/elevation` | Pixel columns (`height` on a pixel series), the automatic tilt they ask for, and spike series (`type: 'spike'`) | `import { elevation } from 'apexmaps/elevation'` | `dist/apexmaps.elevation.min.js` |

```js
import ApexMaps from 'apexmaps'
import { story } from 'apexmaps/story' // or: const { story } = require('apexmaps/story')
import { elevation } from 'apexmaps/elevation'

ApexMaps.use(story, elevation) // or one at a time
```

```html
<!-- Either order: the script build registers itself whenever it runs. -->
<script src="apexmaps.min.js"></script>
<script src="apexmaps.story.min.js"></script>
<script src="apexmaps.elevation.min.js"></script>
```

- **When it takes effect.** Maps created after registration use the module. A map rendered before
  it loaded (an async script, a lazy `import()`) picks it up on its next `updateOptions()`, and
  `updateOptions({})` is enough. `ApexMaps.use()` itself never touches a live map.
- **Without it the map still draws**, without that feature: a `story` with scenes draws the page's
  own options, with no scenes and no controls, and `map.story` is `null`; a pixel series with
  `height` draws flat dots and `geo.view.tilt: 'auto'` stays 0 (a numeric tilt still tilts, since
  the tilt itself is core, and is licensed as `elevation` either way); a spike series is skipped.
  The dev diagnostics give the exact import line and script file. No error, and no watermark for a
  feature that was not drawn.
- **One release.** A module carries no copy of the core: it reaches the map through a narrow
  interface the core hands it. Load it from the same ApexMaps release as the core; a copy built for
  an incompatible core is not used, and the dev diagnostics say so.
- **Registering twice is once**, whether through `use()`, the script build, or both.
- **Types stay in the core.** The module's options are part of `ApexMapsOptions`, so a config is
  type-checked whether or not the module is loaded.
- **Styles come with it.** Each map injects the module's stylesheet next to its own, in the document
  head or the shadow root it renders in. `dist/apexmaps.css` carries every module's rules, for a
  page that links the stylesheet itself.
- **SSR-safe.** Importing a module, or loading its script build, writes one `globalThis` slot and
  touches no DOM.
- **Frameworks.** The wrappers render the same `ApexMaps` class, so register the module in your app
  code (`ApexMaps.use(story, elevation)` with `ApexMaps` from `apexmaps`) before the component
  mounts.

## Frameworks

```sh
npm install apexmaps react-apexmaps    # or vue-apexmaps, or ngx-apexmaps
```

```jsx
import ApexMaps from 'react-apexmaps'

<ApexMaps options={options} series={series} onFeatureClick={({ key }) => setSelected(key)} height={480} />
```

```vue
<ApexMaps :options="options" :series="series" :height="480" @feature-click="onClick" />
```

```html
<apx-map [options]="options" [series]="series()" [height]="480" (featureClick)="onClick($event)" />
```

Each is built for its own framework's change model rather than adapted from the React one:

- [**React**](wrappers/react): props are compared deeply, so a fresh `options` object on every parent
  render is not a redraw, and a series-only change tweens rather than rebuilding the DOM.
- [**Vue 3**](wrappers/vue): mutating `options` in place on reactive state is seen, and no reactive
  proxy ever reaches the map.
- [**Angular**](wrappers/angular): a standalone component with signal inputs, zoneless-ready. The map
  runs outside the Angular zone and outputs re-enter it, so handlers that set state repaint in zoned
  and zoneless apps alike.

A Svelte wrapper will live in the same tree and is not built yet.

## Try the examples

```sh
npm install
npm run examples          # builds, then serves on http://localhost:8084/examples/
npm run check:examples    # loads every demo and fails on one that errors or draws nothing
```

That is all: the geometry packs are committed under `geo/`, so nothing has to be downloaded or
generated first. `npm run data:build` only exists to regenerate them from source.

**One page per feature**, so each demo loads on its own, can be linked to directly, and cannot be
broken by an unrelated one:

| Demo | Shows |
|---|---|
| [choropleth](examples/choropleth.html) | What two option keys and no styling produce |
| [scales](examples/scales.html) | Quantile, Jenks, equal interval and threshold on one skewed dataset |
| [palettes](examples/palettes.html) | All 17 ramps, and the automatic diverging choice |
| [normalize](examples/normalize.html) | Counts versus rates, side by side |
| [projections](examples/projections.html) | Eight projections, spec objects, rotation |
| [basemap](examples/basemap.html) | Geometry with no data, and label collision |
| [patterns](examples/patterns.html) | A tile per region, with the colour still leading |
| [image-fill](examples/image-fill.html) | A picture per region, clipped to its own outline |
| [honeycomb](examples/honeycomb.html) | One hexagon per state, and the same map toggled back to real boundaries |
| [cartogram](examples/cartogram.html) | States sized by electoral votes, toggled between geography, hex tiles and circles, new data, the world, and a drilldown |
| [hexbin](examples/hexbin.html) | Twenty thousand points binned, and what drawing every one of them costs |
| [pixel](examples/pixel.html) | A choropleth sampled into dots: four shapes, two grids, a globe, and no small country lost |
| [columns](examples/columns.html) | The dots stood up as columns: tilt, shape, a total shared per dot, cities binned onto the lattice; then spikes on a turning globe, standing up or radially |
| [bubbles](examples/bubbles.html) | Square-root versus linear sizing, second colour encoding |
| [markers](examples/markers.html) | Seven shapes, categorical colour, clustering |
| [arcs](examples/arcs.html) | Great circles, antimeridian cutting, curvature, travelling flow |
| [registry](examples/registry.html) | Three packs with no configuration, plus the catalogue |
| [joins](examples/joins.html) | A failing join explained, then repaired |
| [drilldown](examples/drilldown.html) | States into counties, and back out |
| [selection](examples/selection.html) | Box selection brushing a linked pair of maps |
| [camera](examples/camera.html) | flyTo, easeTo, fitBounds, interruption, flying across a globe |
| [a11y](examples/a11y.html) | Keyboard navigation, generated description, data table |
| [theming](examples/theming.html) | Dark mode, CSS custom properties, responsive rules |
| [extending](examples/extending.html) | registerMap with a floor plan, registerPalette, a loader function |
| [bench](examples/bench.html) | Frame times in your own browser, up to 3,231 features |

`check:examples` opens all of them in headless Chromium and fails on a console error, a demo that
never becomes ready, a map that drew zero marks, or a page missing from the index. The blank-map case
is the one worth automating: a demo that throws is obvious, while a demo that renders nothing because
a pack id moved looks fine in a diff.

## The geometry registry

Finding, converting and hosting boundaries is the tax on every map project, and it is paid before any
chart is drawn. So the geometry is part of the product:

```js
geo: { map: 'world/countries@110m' }   // canonical id
geo: { map: 'world/countries' }        // detail-free: the lightest one
geo: { map: 'us' }                     // states
geo: { map: 'jp/prefectures' }         // the country's own word for its tier
geo: { map: 'eu/nuts2@20m' }           // Eurostat regions
geo: { map: 'us', layout: 'hex' }      // the same states as one hexagon each
```

Seven region sets also have a **hex tile layout**, which is the same regions drawn as
equal cells instead of real boundaries: `us` (51), `jp` (47), `eu` (37), `br` (27), `de` (16),
`ca` (13) and `au` (8). Reach one with `layout: 'hex'` or by its own id (`us/states@hex`,
`au/hex`). The layout is keyed the way its boundary pack is keyed, so one dataset serves both,
and it resolves independently: asking for the honeycomb never downloads the boundaries.

### Hexagons twice, for two different things

`layout: 'hex'` and `type: 'hexbin'` both draw hexagons and are unrelated, which is worth
saying once because the word does double duty:

|  | `layout: 'hex'` | `type: 'hexbin'` |
|---|---|---|
| What a cell is | one **region**, placed by hand | one patch of the **projection** |
| What it needs | a region set, and the layout to exist | points with coordinates |
| Cell count | fixed: however many regions | whatever the data and the radius give |
| Boundaries | replaced by it | ignored by it, so it sits on a basemap |
| Reading it | which region, at equal weight | how much landed where |

A hexbin is the answer to more points than pixels. Twenty thousand markers give you the shape
of the data without its magnitude, because overlapping marks stop counting once they overlap.
Binning aggregates instead: `count` by default and needing no value field, or `sum`, `mean`,
`min`, `max` over one. The radius is in screen pixels, so the lattice **refines as the reader
zooms** rather than magnifying, rebuilt at quantized levels so a pan never re-bins. The colour
domain follows the bins, which means the class breaks move with the zoom and the legend moves
with them; pass `scale.domain` to pin them when two maps have to be compared.

Turning a layout on or off through `updateOptions` morphs the regions between the two
representations rather than swapping them: each outline is resampled at equal arc length,
rotated to its closest match and walked to its cell. It is not decoration. The hardest thing
about reading a cartogram is knowing which cell is which region, and watching Texas walk to
its own is what tells you. It runs off `chart.animations` and stands down above the motion
budget, since unlike every other transition here it is vertex work every frame. A grid has no
geography, so while one is drawn `geo.projection`, `geo.view.fit` and `geo.tiles` stand down in
favour of the layout's own plane and framing; they apply again when it is switched off, and each
switch returns the camera to the new view's fit.

Every one is hand-authored, because no country has a canonical tilegram and curating the table
*is* the work. `npm run check:layout` scores each against the boundary pack it claims to
represent: whether west-to-east and north-to-south order survive, and what share of the real
shared-arc borders still touch. All seven have no order errors; borders kept run from 72%
(Germany) to 100% (Australia). Where a compromise is forced the pack records it in prose and
exempts the pair by name, so a decision already taken cannot hide a new mistake.

### Dorling cartograms

A hex layout gives every region the same weight. A Dorling cartogram gives each region the weight
of a number: every region becomes a circle whose area is proportional to its value, placed as near
where the region is as the other circles allow.

```js
geo: {
  map: 'us',
  layout: { type: 'dorling', size: { field: 'votes' }, name: 'Electoral votes' },
},
series: [{ joinBy: { data: 'key' }, data, valueField: 'margin' }]
```

`'dorling'` on its own is the short form. `size` is the object a bubble series takes: `field`
defaults to the first region series' `valueField`, then `'value'`, and a field a row lacks is read
from the region's properties, so a pack carrying a figure needs no data at all. Radii run from
zero, so area stays true to the value, with a floor of 1.5 px so a region at zero stays visible,
hoverable and able to morph back. Pass `size.domain` to keep circles comparable across updates, or
`size.range` (pixels at the size the map opened at) to choose the sizes yourself. `gap` is the
space between neighbours in pixels, and `name` titles the size legend, the size column of the data
table and the accessible description.

The circles are computed from the boundaries the map has already loaded and fitted, so there is no
table to author and nothing extra to download, and it works on every pack and on registered or
inline geometry. Each circle starts where its region's label would sit; the packing pushes
neighbours apart while a fading pull holds each near home. It is deterministic, so the same data
draws the same picture on every load. `geo.projection`, `geo.view.fit` and `geo.view.padding`
decide where the regions are, and the circles are packed inside the box the geography was fitted
to, so they land on the pixels the geography covered. A toggle keeps the camera and the reader
watches the regions they zoomed into swell in place. Regions outside that box (the overseas
departments under the metropolitan bounds of `fr`, or the states beyond a `view.fit` box) have no
circle, and the diagnostics name them.

New data through `updateSeries` solves again starting from where the circles are, so only the
circles that have to move do, and each morphs to its new size. A colour-only update moves nothing.
A resize only rescales. A legend click dims a class without resizing anything. Each drilldown level
is a cartogram of its own that grows out of the circle that was clicked, and switching between the
boundaries and the circles while drilled keeps the trail. A county map (3,000 circles) solves in
tens of milliseconds on a desktop and swaps rather than morphs.

The price is position. Circles cannot overlap, so small, crowded regions get pushed out:
Connecticut ends up east of Rhode Island. The accessible description says that regions are drawn
near their place but not on it. Regions the projection cannot place (the territories under
`albersUsa`) are left out and named in the diagnostics.

26 boundary packs cover world countries and coastline, US states and all 3,231 counties, NUTS levels 0 to 3,
and admin-1 for China, India, Japan, Germany, the UK, France, Italy, Canada, Brazil, Russia, Mexico,
Australia, South Korea, Spain and Indonesia. Nothing is fetched until a pack is used, and one pack is
one request no matter how many aliases or maps on the page ask for it.

Four things travel with each pack, and each removes a bug the caller would otherwise hit: a
**recommended join key** (`us/states` joins on `"CA"`, admin-1 packs on ISO 3166-2 codes, because
generic detection would give all 47 Japanese prefectures the key `JPN`), **repaired identifiers**
(Natural Earth publishes `ISO_A3` as `-99` for France and Norway, so anyone joining on `iso_a3` loses
two countries silently), a **recommended projection and view** for the packs where the generic
default is wrong rather than merely suboptimal (`us` gets `albersUsa`; NUTS gets EPSG:3035 and a
mainland view), and **provenance** through `ApexMaps.mapMeta(id)`, with required attribution rendered
automatically.

The dataset ships as a separate package, [`apexmaps-geo`](geo/README.md), versioned independently:
boundaries change on their own schedule, and a boundary correction should not require a library
upgrade. By default packs are fetched from jsDelivr, so nothing needs installing.

```sh
npm install apexmaps-geo   # only when you want the files locally
```

```js
ApexMaps.setGeoSource((file) => import(`apexmaps-geo/${file}`).then((m) => m.default))  // no network
ApexMaps.setGeoSource('https://cdn.example.com/apexmaps-geo/')                         // self-hosted
```

> **Status:** `apexmaps-geo@1.1.0` is published, so the 26 boundary packs and the seven hex layout
> files load from the default CDN source with no configuration. `npm run check:geo` reads this
> repository's own `geo/` directory, not the CDN: when a new pack lands here, check the CDN has it
> before relying on it in production.

## Pixel maps

`type: 'pixel'` is a choropleth with a different mark: the same rows, join and scale, drawn as
a lattice of dots inside each region instead of a fill. Every lattice point that lands in a
region becomes one of its dots, whole, and the borders are never drawn.

```js
series: [{ type: 'pixel', joinBy: 'name', data, shape: 'hexagon', spacing: 2.5 }]
```

`shape` is `circle`, `square`, `hexagon` or `diamond`, and the lattice follows it so every shape
tiles at `size: '100%'`. `grid: 'geo'` (the default) lays the lattice over the map once and keeps
each dot as a place, so zooming magnifies it; on a globe it is laid on the sphere and turns with
it. `grid: 'screen'` keeps it on the screen and refines it as the reader zooms. A region too
small to catch a lattice point still gets one dot, and each region stays one element, so the
legend, tooltip, selection, keyboard focus and drilldown all work as they do on a choropleth.
[pixel.html](examples/pixel.html) puts every option on a control panel.

### Height

`height` stands each dot up as a column, under one fixed oblique view. Columns are the opt-in
[`apexmaps/elevation`](#opt-in-modules) module; without it the dots are drawn flat:

```js
import { elevation } from 'apexmaps/elevation'
ApexMaps.use(elevation) // once, or load apexmaps.elevation.min.js

series: [{ type: 'pixel', joinBy: 'name', data, shape: 'hexagon', height: true }]
```

`height: true` repeats the series' value, so colour and height agree. An object picks a
`field`, a `scale` (`'linear'` by default, because a column is read by its length), a `domain`,
a `range` in pixels at the opening zoom, a `name` and the side `shading`. The tallest column is
eight rows of dots unless `range` says otherwise, at least 24px and at most 15% of the plot's
shorter side, and the map is fitted so it stays inside the plot.

- **`geo.view.tilt`** is how far the map is tipped back, 0 to 60 degrees. `'auto'` (the default)
  is 35 when a pixel series has height (and the elevation module is there to stand it up) and 0
  otherwise. North stays up, there is no perspective,
  and the reader cannot drag it to another angle. A globe and a tile underlay draw untilted.
- **`per: 'dot'`** shares a region's value between its dots, so a block's volume is the value:
  the honest choice for totals. With the default `per: 'region'`, a large region's block grows
  with its area as well as its value, which suits rates and averages.
- **`data`** bins points onto the lattice (the hexbin datum, combined by `aggregate`, default
  `'sum'`), so cities or gridded population rise as peaks out of their region rather than as
  one plateau per region. The region's colour still comes from the series' own data.

Colour stays the primary encoding. A column is judged against neighbours whose bases the
columns in front can hide, so height is best kept to the measure the colour already shows.
Every face answers the pointer as its region, so a tall column standing in front of another
region names itself. Hovering or focusing a region raises its columns above the rest by
`states.hover.lift` (6px), which also brings a region hidden behind taller rows into view; muting
a class in the legend lays its columns flat; and debug mode names any region wholly hidden. The
legend gains a height key of three reference columns, drawn again as the reader crosses zoom
levels, since columns ride the zoom like the ground.

Columns grow out of the ground in a ripple when `chart.animations.entrance` is on, and tween to
new heights on `updateSeries` or a legend toggle. Past 4,000 faces, or under
`prefers-reduced-motion`, they change height without moving, and an export always writes the
settled heights. The columns and the tilt are licensed, as `elevation` (see Licensing), the tilt
even with nothing standing on it.
[columns.html](examples/columns.html) puts tilt, shape and `per` on controls.

On an orthographic globe there is no tilt, since the globe is already seen from the side, so a
pixel series with height stands each dot up as a spike out from the centre of the sphere
instead. Spikes on dots behind the globe that clear the limb are drawn too, clipped to the sky
outside the disc, and the globe is fitted with room round it for the tallest, which is 35% of
the radius unless `range` says otherwise.

## Spikes

`type: 'spike'` is a point series whose value is a spike's length. Spikes come with the
[`apexmaps/elevation`](#opt-in-modules) module, as columns do; without it a spike series is
skipped, with a note in the dev diagnostics:

```js
import { elevation } from 'apexmaps/elevation'
ApexMaps.use(elevation)

series: [{ type: 'spike', name: 'Population (M)', data: cities }] // { name, lon, lat, value }
```

Rows are placed as bubbles are, by `lon`/`lat` or by a `joinBy` to a region, which puts the
spike on the region's largest part. `height` takes the same `field`, `scale`, `domain` and
`range` as a bubble's `size`, with a linear scale by default because a spike is read by its
length, and a tallest of 15% of the plot's shorter side. `width` is the base in pixels (7 by
default). Spikes are painted back to front, so a tall spike in front covers the ones behind
it; each is a lit half and a shaded half, which is what makes it read as standing up. Like
bubbles, they keep their size on screen as the reader zooms. The pointer finds a spike along
its whole length, the tooltip points at its tip, and the legend gains a key of three reference
spikes. Past 2,000 rows spikes are painted as a few batched paths and found by proximity.

`direction: 'radial'` stands spikes out from the centre of an orthographic globe, so the ones
near the limb rise into the sky, including spikes on places that have turned out of sight.
A spike near the centre of the disc points at the reader and shows little of its length, so
radial spikes present a globe rather than compare values: `'up'` is the default everywhere, and
debug mode says when many spikes face the reader. The key under a radial globe measures a spike
at the limb, the one place it shows its whole length. On any other projection `'radial'` falls
back to `'up'`, with a warning.

Spikes standing up are free on any map, a globe included (the module costs nothing to register).
Radial spikes are licensed, as `elevation`. [columns.html](examples/columns.html) shows both on a turning globe.

## Performance

Measured in headless Chromium with the frame rate unclamped. `npm run examples` then open
[bench.html](examples/bench.html) to run it on your own machine.

| Pack | Features | Parse | Render | Reproject | JS per frame | Frame p50 | Frame p95 |
|---|---|---|---|---|---|---|---|
| `world/countries@110m` | 177 | 0.4 ms | 29 ms | 14 ms | 0.1 ms | 0.5 ms | 0.9 ms |
| `eu/nuts3@20m` | 1,514 | 1.5 ms | 42 ms | 33 ms | 0.1 ms | 1.2 ms | 1.6 ms |
| `us/counties@10m` | 3,231 | 3.0 ms | 331 ms | 87 ms | 0.1 ms | 2.4 ms | 3.1 ms |

The budget is a p95 pan and zoom frame under 16 ms at 3,000 features. It comes in at **3.1 ms with
3,231 features**, and **0.1 ms of that is library code**: features live in world space under a single
group, so a camera frame writes one `transform` on one element and the per-frame cost in our code is
constant in the feature count. CI enforces that invariant rather than the milliseconds
([test/perf.test.ts](test/perf.test.ts)), because a wall-clock assertion would flake on a loaded
runner, get skipped, and then nothing would be enforced.
[Run the numbers yourself](examples/bench.html).

## Joins fail loudly

Around nine in ten real-world map failures are join failures, and every library renders them as
silent grey. In development ApexMaps prints what actually happened:

```
join: 3/6 data rows matched 3/177 features (geometry key "name", data key "name")
  3 data row(s) did not match geometry:
    "Ivory Coast" -> did you mean "Côte d'Ivoire"?
    "United States" -> did you mean "United States of America"?
  174 feature(s) had no data (rendered as no-data): Fiji, Tanzania, W. Sahara, ...
```

Available programmatically as `map.diagnoseJoin()`. Matching stays exact by default, because silently
guessing turns an obvious failure into a plausible wrong answer; `fuzzyJoin: true` applies the
suggestions and reports every substitution.
[More on one-to-many joins](examples/joins.html).

## API sketch

```js
const map = new ApexMaps(element, {
  chart: { height: 520, animations: { enabled: true } },
  geo: {
    map: 'world/countries@110m',   // registry id, URL, GeoJSON or TopoJSON
    projection: 'equalEarth',      // name, or { name, rotate, parallels, ... }
    view: { fit: 'data', padding: 24 },
    graticule: { show: true, step: 20 },
    sphere: { show: true },
    // On a webMercator map only. Off unless a url is given.
    // tiles: { url: 'https://tiles.example.com/{z}/{x}/{y}.png', attribution: '…', minZoom: 4 },
  },
  series: [
    {
      type: 'choropleth',
      name: 'Unemployment rate',
      joinBy: ['iso_a3', 'code'],         // [geometryProperty, dataKey]
      data: [/* ... */],
      normalizeBy: 'population',          // legend retitles itself
      scale: { type: 'quantile', classes: 5, palette: 'blues' },
      fill: { pattern: { type: 'dots' } },   // or { image: { src } }, both licensed
      drilldown: { map: 'us/counties' },     // child level, scoped to the clicked feature
    },
    {
      type: 'bubble',
      name: 'Metro population',
      // Positions come from the data, or from geometry centroids via joinBy.
      data: [{ name: 'Tokyo', lon: 139.7, lat: 35.7, value: 37_400_000 }],
      size: { scale: 'sqrt', range: [3, 28] },   // sqrt is the default, and why
      colorScale: { palette: 'reds' },           // optional second encoding
    },
    {
      type: 'marker',
      name: 'Sites',
      data: [{ name: 'Depot 4', lon: -0.12, lat: 51.5, kind: 'depot' }],
      shape: 'pin',                   // 7 shapes, all generated paths
      colorBy: 'kind',                // ordinal scale plus a legend
      cluster: { radius: 60 },        // merges by distance, dissolves on zoom
    },
    {
      type: 'arc',
      name: 'Weekly flights',
      // Endpoints may be [lon, lat] pairs or geometry keys.
      data: [{ from: [103.99, 1.36], to: 'GBR', value: 900 }],
      geodesic: true,                 // default: the real great circle
      flow: true,                     // beads travelling from -> to
      endpoints: { show: true },
    },
  ],
  dataLabels: { enabled: true, collision: 'hide' },
  interaction: {
    zoom: { enabled: true, wheel: true, controls: { position: 'top-right' } },
    pan: { enabled: true, inertia: true },
    rotate: { enabled: 'auto' },    // a drag spins a globe instead of panning it
    selection: { multiple: true, rectangle: true, modifier: 'shift' },
  },
  link: { group: 'dashboard' },   // brush this map, brush the others (licensed)
  legend: {
    position: 'bottom',           // 'top' | 'left' | 'right' too; a side is a column
    style: 'gradient',            // one bar; classed scales draw as hard bands
    marker: true,                 // arrow on the bar tracks the hovered feature
  },
  tooltip: { formatter: ({ name, value }) => `${name}: ${value}` },
  a11y: { enabled: true, description: 'auto', dataTable: false },
  locale: { zoomControls: { zoomIn: 'Agrandir', zoomOut: 'Réduire', reset: 'Réinitialiser' } },
})

await map.render()

map.camera.flyTo({ center: [2.35, 48.85], zoom: 8 })   // a pan here, a rotation on a globe
map.zoomIn(); map.zoomOut()     // one step, what the buttons and the +/- keys do
await map.resetView()           // back to the opening fit, and a globe's opening spin
map.rotateTo([-25, -18])        // turns the sphere, on a projection that can be turned
await map.frameFeature('FRA', { padding: 40 })
await map.setView({ fit: ['FRA', 'DEU'] })             // absolute: the same view from anywhere
await map.setView({ center: [2.35, 48.85], zoom: 8 })   // zoom is map.zoom's camera scale
const landed = await map.setView({ rotate: [-10, -45, 0] }) // false if a gesture took over
await map.drillTo('FRA')        // as a click would; drillUp() / drillUp(Infinity) climb back
map.setSelection(['FRA', 'DEU'])
map.updateSeries([{ name: 'Unemployment rate', joinBy: ['iso_a3', 'code'], data: next }])
await map.updateOptions({ geo: { projection: 'mercator' } })
map.on('featureClick', ({ key, value, datum }) => {})
map.on('viewChange', ({ bounds, center, zoom, rotate }) => {})   // every pan, zoom and turn
map.getView()                   // the same, now
const spec = map.toSpec()   // JSON-serialisable
```

### Story scenes

A story is a list of scenes in the options. A scene is an absolute map state, and anything it leaves
out carries over from the scene before, so the map lands on the same picture however the reader got
there. The scene schema is provisional in 1.x. Stories are the opt-in story module
([Opt-in modules](#opt-in-modules)): register it once, or load `apexmaps.story.min.js`.

```js
import ApexMaps from 'apexmaps'
import { story } from 'apexmaps/story'

ApexMaps.use(story)

const map = new ApexMaps(el, {
  geo: { map: 'world/countries@110m', projection: 'orthographic' },
  series: [{ name: 'Days above 35°C', data, drilldown: { map: (c) => (c.key === 'IND' ? 'in/admin1' : null) } }],
  annotations: { features: [{ id: 'mh-note', key: 'IN-MH', label: 'Maharashtra' }] },
  story: {
    scroll: { steps: '.step', line: 0.6 }, // or leave it out for controls on the map
    deepLink: true,                        // ?scene=india opens on that scene
    scenes: [
      { id: 'planet', label: 'A warming planet', view: { rotate: [-20, -15] } },
      { id: 'india', label: 'India', view: { fit: ['IND'], padding: 48 } },
      { id: 'states', label: 'Inside India', drillPath: ['IND'] },
      { id: 'mh', label: 'Maharashtra', selection: ['IN-MH'], annotations: ['mh-note'], view: { fit: ['IN-MH'] } },
      { id: 'back', drillPath: [], view: null },
    ],
  },
})

await map.story.goTo('india')   // true once landed, false if a newer request won
map.story.next(); map.story.prev(); map.story.play(); map.story.pause()
map.on('sceneChange', ({ id, trigger }) => {})       // the target moved
map.on('sceneChangeEnd', ({ id, exact }) => {})      // it landed
```

In a scroll story the wheel, drag, globe spin and zoom buttons default off so the page keeps
scrolling over the pinned map; set them in `interaction` to keep them. [`examples/story.html`](examples/story.html)
shows both kinds.

### Statics

```js
ApexMaps.setLicense(key)                        // shared across the ApexCharts family
ApexMaps.use(story, elevation)                  // opt-in modules, see Opt-in modules
ApexMaps.registerMap(id, geometry, meta)        // meta carries source, licence, vintage
ApexMaps.registerLayout(id, { keyField, cells }) // one equal cell per region
ApexMaps.registerProjection(name, factory)
ApexMaps.registerPalette(name, { kind, stops })   // a family theme's tokens.series works by name too
ApexMaps.listMaps()
ApexMaps.listProjections()
ApexMaps.listPalettes()
ApexMaps.palette('blues')                       // { kind, stops, colorblindSafe }
ApexMaps.mapMeta('us/counties@10m')             // source, licence, vintage, key, view
ApexMaps.catalogue()                            // every built-in pack, with provenance
```

## Theming

The map's chrome is styled with CSS custom properties under the `--apexmaps-*`
namespace. Set any of them on the container or anywhere above it (`:root`, a
dashboard panel, the host element of a web component the map renders inside)
and the map follows, with no configuration:

```css
.my-map {
  --apexmaps-surface: #faf7ff;
  --apexmaps-border: rgba(91, 33, 182, 0.2);
  --apexmaps-focus: #5b21b6;
}
```

Four more tokens back colours the map paints itself rather than through the
stylesheet. Each sits below the option that sets the same thing, so a value you
pass in the options still wins:

| Token | Paints | Default (light / dark) | Option that wins |
| --- | --- | --- | --- |
| `--apexmaps-basemap` | The land drawn when no feature series is configured | `#dfe4ea` / `#374151` | `geo.fill` |
| `--apexmaps-no-data` | Features with no value, and the legend's no-data swatch | `#eeeeee` / `#374151` | `scale.nullColor` |
| `--apexmaps-outline` | Default region and symbol outlines | `#ffffff` | a series' `stroke.color` |
| `--apexmaps-selected` | The selected feature's outline | `#111111` | `states.active.stroke` |

These are read when the map renders and on every `updateOptions` call, so after
changing one on a live page, call `updateOptions({})`. Data labels read
`--apexmaps-fg` and `--apexmaps-surface` (or `--apx-fore` and `--apx-surface`)
the same way, to give each label whichever of the two contrasts more with the
region under it, and `--apexmaps-halo`, when set, becomes their halo with the
text picked against it. Until that call, a live change leaves each label on the
colour it was given, still readable on its unchanged region.

### Family tokens (`--apx-*`)

Every product in the ApexCharts family reads the same root tokens, so a page
can state its brand once and have maps, plots, trees, flow diagrams and Gantt
charts all follow:

| Token | Role |
| --- | --- |
| `--apx-accent` | The colour that means interactive or selected |
| `--apx-fore` | Text and anything that must stay legible on the surface |
| `--apx-grid` | Hairlines: borders and separators |
| `--apx-surface` | The plane content sits on |
| `--apx-series-1` … `--apx-series-N` | An ordered categorical palette (1-based) |
| `--apx-font-family` | The typeface |

```css
:root {
  --apx-accent: #5b21b6;
  --apx-fore: #1f2933;
  --apx-grid: rgba(0, 0, 0, 0.12);
  --apx-surface: #ffffff;
}
```

Custom properties inherit, so declaring them on `:root` reaches every chart on
the page. They sit **below** anything you set yourself, so adopting them cannot
change a map you had already themed:

```
--apexmaps-* you set  >  --apx-* family token  >  built-in default
```

`--apexmaps-fg`, `--apexmaps-surface`, `--apexmaps-border` and
`--apexmaps-focus` take them. `--apexmaps-bg` deliberately does not: its default
is `transparent` so your own card shows through, and painting it with
`--apx-surface` would cover a background you chose.

The series read two of them:

- `--apx-series-1` … `--apx-series-N` replace the built-in `apex` list as the
  default for every ordinal scale (a marker series' `colorBy`, an ordinal
  `colorScale`), and row 1 is the colour of a bubble, marker or line series
  that sets no `color`. The list is taken whole, up to its first gap. A
  `palette` on the series, a `colorScale.palette`, or `theme.palette` wins, and
  naming `theme.palette` keeps the built-in list for the rest. Arcs keep their
  own colour. Sequential and diverging ramps never take them.
- `--apx-font-family` sets the map's font unless `chart.fontFamily` is passed
  (`'inherit'` included).

A palette name the map does not know is looked up on the family theme registry
in apex-commons, so a brand palette registered once for the charts with
`registerTheme('acme', { tokens: { series: [...] } })` is also `palette: 'acme'`
here.

To keep a map on its built-in look whatever the page sets, pass
`theme: { tokens: false }`: every `--apx-*` token is ignored, in the stylesheet
and in JS. Your `--apexmaps-*` tokens still apply.

### Ignite UI

Ignite UI theming is an add-on. Load it once and maps follow the Ignite UI
theme on the page: the series colours, text, borders, focus ring, tooltip
surface, font, the basemap and no-data greys, outlines, and light or dark.

```js
import 'apexmaps/ignite-ui'
```

Without a bundler, load `dist/apexmaps.ignite-ui.min.js` with a script tag,
before or after `apexmaps.min.js`. Load it before the first render: a map
rendered earlier picks it up on its next `updateOptions()` (call
`updateOptions({})` to apply it at once).
Without the add-on the `--ig-*` tokens are ignored, with no error; the `--apx-*`
and `--apexmaps-*` tokens work either way. It is free and needs no licence key.

The theme ranks below everything you set:

```
options  >  --apexmaps-*  >  --apx-*  >  theme.palette  >  Ignite UI  >  built-in default
```

| Map role | Ignite UI token |
| --- | --- |
| Series rows 1 to 6: the ordinal palette, and row 1 for a bubble, marker or line series with no `color` | `--ig-primary-seed`, `-secondary-`, `-info-`, `-success-`, `-warn-`, `-error-seed` (each else `-500`) |
| Series rows 7 to 12, then 13 to 18 | The same six at `-300`, then at `-700` |
| Text, muted text, borders | `--ig-gray-800`, `--ig-gray-600`, `--ig-gray-300` |
| Focus ring | `--ig-primary-seed` |
| Tooltip and zoom controls | `--ig-surface-overlay` (Ignite UI 7.5 and later; the built-in surface before) |
| Basemap, no-data | `--ig-gray-100`, `--ig-gray-200` |
| Region and symbol outlines | The paper: `--ig-surface-base`, else `--ig-surface-500` |
| Basemap outlines | `--ig-gray-300`, like the borders: the paper beside `--ig-gray-100` would leave none |
| Selected outline | `--ig-gray-800` |
| Font | `--ig-font-family` |
| Light or dark | `--ig-theme-variant` |

- With `theme.mode` unset, a dark Ignite UI theme turns the map dark, and the
  map's own background stays transparent so the page's surface shows through
  (`--apexmaps-bg` and `chart.background` still paint). A mode you pass wins,
  and a light theme changes nothing about the mode.
- Text, lines, surfaces and the greys apply only while the map's mode is the
  theme's: a dark theme's light greys never land on a light map. The series
  and focus colours apply in either mode.
- `--apx-accent` alone takes row 1 of the series, and the theme fills the rest.
  Where the theme paints the selected outline or the basemap's outlines,
  `--apx-fore` and `--apx-grid` rank above it.
- Sequential and diverging ramps (choropleth classes, hexbin and pixel scales)
  do not change.
- `theme: { designSystem: false }` turns it off for one map, and
  `theme: { tokens: false }` turns it off together with the `--apx-*` tokens.
- It registers the adapter the Apex products share, so ApexTree, ApexSankey
  and ApexGantt on the page follow the theme too. ApexCharts charts take their
  own add-on, `apexcharts/features/ignite-ui`.
- Another product's add-on (`apextree/ignite-ui`,
  `apexcharts/features/ignite-ui` and the others) themes the map as well,
  except the basemap fill and the no-data colour: only `apexmaps/ignite-ui`
  maps those to the theme's greys, so load it when the map is on the page.

### Why dark mode does not take them

A single set of `--apx-*` values describes **one** appearance. The map's mode is
chosen by `theme.mode` (`'light'`, `'dark'` or `'auto'`; unset renders light,
and `'auto'` follows the OS scheme as it switches), not by the page, so
the two can disagree: a page with a light brand surface plus `theme.mode:
'dark'` would paint the dark palette white and put white text on it. Rather than
guess, the dark palette stays self-contained and always legible.

An Ignite UI theme loaded through its add-on is the exception: it states its
own mode with `--ig-theme-variant`, so its dark values reach the dark palette
only from a dark theme. A dark map under a dark Ignite UI theme is on a page
that says it is dark, so there the `--apx-*` tokens apply to the dark palette
too, above the theme, as in light.

To brand dark mode, override the `--apexmaps-*` tokens under `.apexmaps--dark`
(or on the container), which still wins over everything. A `--apexmaps-*` value
you set applies in both modes wherever you set it, so give a token a separate
dark value under `.apexmaps--dark` when the two should differ.

## Opinionated defaults, and why

- **Equal Earth, not Web Mercator.** Most developers never choose a projection, so the default has to
  be the defensible one. Mercator exaggerates high-latitude area by an order of magnitude, which is
  exactly wrong when area encodes a value.
- **Quantile classification with visible breaks.** Every class is populated and the actual break
  values appear in the legend, because classification silently changes a choropleth's conclusion.
- **Signed data is anchored at zero.** When values straddle zero and no palette or domain is set,
  the scale picks a diverging ramp, zero takes its neutral midpoint, and equal magnitudes get
  equal intensity on either side, so a small gain beside a large loss reads as small. Classed
  scales always break at zero. Name a palette, a domain or threshold breaks and the scale takes
  them as given.
- **Ramps sampled in OkLab.** Interpolating through sRGB turns ramp midpoints muddy grey, and readers
  infer magnitude from perceived lightness.
- **No-data is its own colour.** An unmatched feature never falls into the lowest class, which would
  understate it.
- **Winding is repaired on ingest.** A counterclockwise ring makes `d3-geo` render the whole sphere
  minus your polygon: solid fill, identical centroids for every feature, nothing thrown.
- **A map takes only the touch gestures it uses.** One-finger drags go to the map when it pans,
  spins a globe, or draws a selection box with `selection.modifier: 'none'`; pinches go to it when
  it zooms; every other gesture stays with the page. A map with zoom and pan both off, as a hex
  layout is by default, lets a phone reader scroll straight past it. The value is written inline
  on `.apexmaps-svg` and follows `updateOptions`, so a page no longer needs to force
  `touch-action` there.
- **Accessibility is on by default and free in every tier.**

## Licensing

Dual licensed on the same terms as the rest of the family: a free **Community License** for
individuals, non-profits, educators and organizations under $1M USD in annual revenue, budget or
funding (from February 1, 2027; $2M until then, for every version), and a paid Commercial license
at or above that. Whatever your size, shipping ApexMaps inside a
product you distribute, or a hosted product where users build, customize, or configure maps, needs an
OEM license, unless it is a free open-source project that qualifies under the Open-Source Projects
section of the [LICENSE](LICENSE); anyone using the project in their own app or product still follows
the terms above. One key covers every Apex product your plan includes, so a customer whose plan
includes the ApexMaps Premium features does not buy a second key for maps.

What is licensed is a **set of features**, not map count, map size, or geometry downloads. There is
no metering of map loads, no seat counting in the library, and no network call to check anything.

The line is that **a map that answers a question needs no key, and a map that becomes an application
uses Premium features that do.** The key is separate from the license itself, which applies to every map. A rule rather than a list, because a list invites an argument per feature and a rule
survives the next one.

| No key needed | Premium (needs a key) |
|---|---|
| `choropleth`, `bubble`, `marker` and `spike` series (spikes standing up, on any map), and the automatic basemap | Point clustering (`cluster`) and point density (`type: 'hexbin'`) |
| Every one of the 13 built-in projections, with spec objects | Projections you register yourself (`registerProjection`) |
| The geometry registry, all 26 packs, provenance and attribution | Drilldown and the breadcrumb (`drilldown`) |
| Real boundaries, in every pack and projection | Hex tile layouts (`layout: 'hex'`, `registerLayout`), Dorling cartograms (`layout: 'dorling'`) and pixel maps (`type: 'pixel'`) |
| Tooltips, legends, labels, data labels, states and themes | Editorial annotations (`annotations`) |
| Zoom, pan, pinch, hover, click and box selection, the camera API and the `viewChange` event | `arc` and `line` route series |
| Joins, including `fuzzyJoin`, and the join diagnostics | Linked selection across maps (`link: { group }`) |
| Scales, palettes, size legends, responsive rules | Story scenes (`story`, counted when the story module is registered and runs them) and the story entrance (`chart: { context: 'story' }`) |
| Flat fills, in every scale and palette | Pattern fills (`fill: { pattern }`) and image fills (`fill: { image }`) |
| PNG and SVG export | Presentation mode, map-to-chart morphing, time playback, the WebGL tier *(not built yet)* |
| The accessibility layer | Raster tile underlay (`geo.tiles`) |
| Flat maps seen from straight above, and the orthographic globe | A third dimension: a tilted view (`geo.view.tilt`, with or without the elevation module), and, when the elevation module is registered and draws them, columns (`type: 'pixel'` with `height`) and marks standing off a globe (pixel `height`, or spikes with `direction: 'radial'`) |

Without a valid key the licensed features **still work, in full, with a watermark on the map**. That
is deliberate: evaluate the thing before paying for it, in your own app, with your own data. A valid
key removes the watermark, without a reload. A map that uses none of them renders clean, with or
without a key.

```js
ApexMaps.setLicense('APEX-xxxxxxxx') // before rendering; applies to every map on the page
```

One key covers every Apex product your plan includes. Current releases share the license on the page,
so one `setLicense()` call on any of them licenses the others: a page that already calls
`ApexCharts.setLicense()` needs no second call for its maps. Calling it on each library is harmless,
and is still needed for ApexGrid Enterprise and for older releases that predate the shared license. Get a license at
[apexcharts.com/pricing](https://apexcharts.com/pricing).

Two commitments that do not change with tier:

- **Accessibility is never gated.** Free in every tier, permanently, along with the free tier's
  answer to colour vision: the `okabeIto` palette and the automatic diverging-palette selection.
  Pattern fills are the cartographic and print form of the same idea and are priced with the
  authoring surface. That is a pricing decision rather than a technical one, and it lives in
  [`src/core/premium.ts`](src/core/premium.ts) where it can be argued with.
- **No mandatory network calls.** The default build fetches nothing and phones home to nothing.
  Geometry is fetched only when you name a pack, from wherever you point `setGeoSource()`.

## Geometry and licences

**The software licence does not cover the geographic data**, which is published by third parties
under its own terms. [LICENSE](LICENSE) lists each source and its obligations.

The three sources used are permissively licensed: Natural Earth 5.1.1 and US Census TIGER/Line are
public domain, Eurostat GISCO NUTS is CC BY 4.0 with EuroGeographics terms and is credited on screen.
**GADM is deliberately not used**: it is non-commercial only, which is a licence trap that has caught
other products. Boundary policy is recorded rather than decided, and `mapMeta(id).boundaries` says
whose view a pack carries.

## Development

```sh
npm test                # vitest, including the real geometry packs and perf invariants
npm run test:coverage
npm run lint
npm run typecheck
npm run format          # prettier, config matches apexcharts-js
npm run build           # rollup bundles + tsc declarations (cleans dist/ first)
npm run check:size      # fail if a bundle crosses its gzipped budget (core 150 kB, story 15.5, elevation 16)
npm run check:license   # drive the BUILT bundle through licence enforcement (gates publishing)
npm run check:geo       # verify the geo/ dataset and the library agree (gates publishing)
npm run check:layout    # score every hand-authored hex layout against its boundary pack
npm run check:geo-source # verify the default CDN geometry source actually serves geometry
npm run examples        # build, then serve examples/ on :8084
npm run check:examples  # load every demo in Chromium, fail on an error or an empty map
npm run data:build      # regenerate geo/ from source (needs network, ~45 MB of downloads)

npm run build:wrappers     # build every package under wrappers/ (needs npm run build first)
npm run typecheck:wrappers # check wrapper props against this package's emitted declarations
npm run check:wrappers     # packaging: 'use client' survives, peers external, wrappers subpath imported
```

The framework wrappers are npm workspaces, so one `npm install` covers them and `npm test` runs their
tests alongside the core's. They resolve `apexmaps` through its published `exports`, which is why
`npm test` on a fresh clone wants `npm run build && npm run build:wrappers` first: the Angular suite
tests the built `ngx-apexmaps` package itself, because signal inputs and outputs are initializer APIs
that only exist after the Angular compiler has run. Without them those tests fail with exactly that
instruction rather than a resolution error.

All of it runs on every push and pull request (`.github/workflows/ci.yml`), including the bundle
budget and the demo smoke check, so a claim in this file is a job in that one. **A feature is not
finished until it has a demo page that `check:examples` loads**: the unit tests prove the behaviour,
the demo proves someone can use it, and the check stops the demo rotting.

`data:build` is the only script that touches the network. It caches its downloads in `.geo-cache/`,
and it fails if the packs it produced and the ids declared in `src/core/GeoCatalogue.ts` disagree,
because a catalogue entry with no file is a runtime 404 and a file with no entry is invisible.

## Dependencies

`d3-geo` (ISC) for projections, great-circle interpolation and spherical maths, `topojson-client`
(ISC), `apex-commons` for licensing. `d3-geo` is wrapped rather than reimplemented: spherical
clipping, antimeridian cutting and adaptive resampling are correctness traps that took it years to
get right, and the winding convention alone cost this project three attempts.
