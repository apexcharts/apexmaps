import terser from '@rollup/plugin-terser'
import babel from '@rollup/plugin-babel'
import resolve from '@rollup/plugin-node-resolve'
import commonjs from '@rollup/plugin-commonjs'
import fs from 'fs'
import path from 'path'
import { minifyCss } from './scripts/minify-css.mjs'

const production = !process.env.ROLLUP_WATCH

/** Resolution order for extensionless imports. */
const EXTENSIONS = ['.ts', '.js', '.json']

/**
 * The sheets `dist/apexmaps.css` is built from, in cascade order: the core,
 * then each opt-in module's. One file whichever modules a page loads, so a
 * page under a strict `style-src` policy links one stylesheet.
 */
const STYLESHEETS = ['src/ApexMaps.css', 'src/story/story.css', 'src/elevation/elevation.css']

/**
 * Inlines `import css from './ApexMaps.css'` (and each module's sheet) as the
 * stylesheet's text, minified, which each map injects into its own root when
 * it mounts (the document head, or the shadow root it renders in). The config
 * that emits the asset also writes `apexmaps.css` to dist, unminified and with
 * its comments, so consumers can read or link it separately.
 */
function cssInline(emitAsset = true) {
  return {
    name: 'css-inline',
    buildStart() {
      // `npm run dev` re-emits the asset when any of the sheets changes, even
      // one this config's bundle does not import.
      if (emitAsset) for (const file of STYLESHEETS) this.addWatchFile(path.resolve(file))
    },
    resolveId(source, importer) {
      if (!source.endsWith('.css')) return null
      if (path.isAbsolute(source)) return source
      return path.resolve(path.dirname(importer || './src'), source)
    },
    load(id) {
      if (!id.endsWith('.css')) return null
      const json = JSON.stringify(minifyCss(fs.readFileSync(id, 'utf8')))
      // Text only, no side effect: injecting at module load put the sheet in
      // document.head, which a map inside a shadow root never sees.
      return `export default ${json}`
    },
    generateBundle() {
      if (!emitAsset) return
      const source = STYLESHEETS.map((file) =>
        fs.readFileSync(path.resolve(file), 'utf8').replace(/\n*$/, '\n'),
      ).join('\n')
      this.emitFile({ type: 'asset', fileName: 'apexmaps.css', source })
    },
  }
}

/**
 * Which source files each bundle may load. A module bundle may load only its
 * own folder, its entry files, the shared contract and the generated release,
 * so it carries no core code; the core bundles may load no module file. Type
 * imports are erased before resolution, so they never reach `load`.
 *
 * The core's deny list grows with the move: `src/story/**` joins it once the
 * core stops loading the story files at runtime.
 */
const BOUNDARIES = {
  core: {
    deny: [
      'src/story.ts',
      'src/story.global.ts',
      'src/elevation.ts',
      'src/elevation.global.ts',
      'src/elevation/**',
    ],
  },
  story: {
    allow: [
      'src/story.ts',
      'src/story.global.ts',
      'src/story/**',
      'src/modules/contract.ts',
      'src/release.generated.ts',
    ],
  },
  elevation: {
    allow: [
      'src/elevation.ts',
      'src/elevation.global.ts',
      'src/elevation/**',
      'src/modules/contract.ts',
      'src/release.generated.ts',
    ],
  },
}

/** Whether a repo-relative path matches `pattern`: exact, or under a `dir/**` folder. */
function matches(rel, pattern) {
  return pattern.endsWith('/**') ? rel.startsWith(pattern.slice(0, -2)) : rel === pattern
}

/**
 * Fails the build when a bundle loads a file outside its boundary (see
 * `BOUNDARIES`). Must come before `css-inline`, whose `load` answers first
 * for stylesheets.
 *
 * @param {keyof typeof BOUNDARIES} kind
 * @returns {import('rollup').Plugin}
 */
function boundary(kind) {
  const { allow, deny } = /** @type {{ allow?: string[], deny?: string[] }} */ (BOUNDARIES[kind])
  return {
    name: 'boundary',
    load(id) {
      // Rollup virtual modules (babel and commonjs helpers) are no one's code.
      if (id.startsWith('\0')) return null
      const rel = path.relative(process.cwd(), id.split('?')[0]).split(path.sep).join('/')
      const allowed = allow
        ? allow.some((p) => matches(rel, p))
        : !deny.some((p) => matches(rel, p))
      if (!allowed) {
        this.error(
          `${rel} is not allowed in the ${kind} bundle: a module bundle carries no core code, and the core loads no module file (see BOUNDARIES in rollup.config.js).`,
        )
      }
      return null
    },
  }
}

/**
 * @param {boolean} emitCss Only one config emits the stylesheet asset.
 * @returns {import('rollup').Plugin[]}
 */
const plugins = (emitCss) =>
  /** @type {any} */ (
    [
      cssInline(emitCss),
      resolve({ browser: true, extensions: EXTENSIONS }),
      commonjs(),
      babel({
        babelHelpers: 'bundled',
        exclude: 'node_modules/**',
        extensions: EXTENSIONS,
        // Type-stripping only. Type *checking* is a separate step (`npm run
        // typecheck`), which keeps bundling fast and keeps one source of truth for
        // diagnostics.
        presets: [['@babel/preset-typescript', { allowDeclareFields: true }]],
      }),
      production && terser(),
    ].filter(Boolean)
  )

export default [
  {
    // Browser builds. The entry is default-only so `window.ApexMaps` is the class
    // itself rather than a module namespace object.
    input: 'src/ApexMaps.ts',
    output: [
      {
        file: 'dist/apexmaps.min.js',
        format: 'iife',
        name: 'ApexMaps',
        exports: 'default',
        sourcemap: !production,
      },
      {
        // `.cjs` is required: package.json sets "type": "module", so a `.js` file
        // here would be parsed as ESM and the UMD module.exports branch would
        // never run, making require('apexmaps') resolve to {}.
        file: 'dist/apexmaps.cjs',
        format: 'umd',
        name: 'ApexMaps',
        exports: 'default',
        sourcemap: !production,
      },
    ],
    plugins: [boundary('core'), ...plugins(true)],
  },
  {
    // ESM build, via the re-export entry, so both `import ApexMaps` and
    // `import { ApexMaps }` resolve.
    input: 'src/index.ts',
    output: {
      file: 'dist/apexmaps.esm.js',
      format: 'es',
      exports: 'named',
      sourcemap: !production,
    },
    plugins: [boundary('core'), ...plugins(false)],
  },
  {
    // The `apexmaps/ignite-ui` subpath: the opt-in Ignite UI add-on. Its own
    // entry, so no default bundle carries the Ignite UI map or its colour
    // reader, and a page that wants it loads it in one line or one script tag.
    // It imports nothing from the core, so every format stands alone and a
    // script tag can come before or after `apexmaps.min.js`.
    input: 'src/ignite-ui.ts',
    output: [
      { file: 'dist/apexmaps.ignite-ui.esm.js', format: 'es', sourcemap: !production },
      { file: 'dist/apexmaps.ignite-ui.cjs', format: 'cjs', sourcemap: !production },
      { file: 'dist/apexmaps.ignite-ui.min.js', format: 'iife', sourcemap: !production },
    ],
    plugins: plugins(false),
  },
  {
    // The `apexmaps/story` subpath: scenes that drive the camera, drilldown,
    // layout and data. ESM and CJS, side-effect free:
    // `import { story } from 'apexmaps/story'; ApexMaps.use(story)`. It carries
    // no core code (see BOUNDARIES); the map hands it what it needs when it
    // attaches.
    input: 'src/story.ts',
    output: [
      {
        file: 'dist/apexmaps.story.esm.js',
        format: 'es',
        exports: 'named',
        sourcemap: !production,
      },
      {
        file: 'dist/apexmaps.story.cjs',
        format: 'cjs',
        exports: 'named',
        sourcemap: !production,
      },
    ],
    plugins: [boundary('story'), ...plugins(false)],
  },
  {
    // `apexmaps.story.min.js`: the same module, registering itself, so a
    // script tag works before or after `apexmaps.min.js`.
    input: 'src/story.global.ts',
    output: { file: 'dist/apexmaps.story.min.js', format: 'iife', sourcemap: !production },
    plugins: [boundary('story'), ...plugins(false)],
  },
  {
    // The `apexmaps/elevation` subpath: pixel columns and spike series. ESM
    // and CJS, side-effect free:
    // `import { elevation } from 'apexmaps/elevation'; ApexMaps.use(elevation)`.
    // It carries no core code (see BOUNDARIES); the map hands it what it needs
    // when it attaches.
    input: 'src/elevation.ts',
    output: [
      {
        file: 'dist/apexmaps.elevation.esm.js',
        format: 'es',
        exports: 'named',
        sourcemap: !production,
      },
      {
        file: 'dist/apexmaps.elevation.cjs',
        format: 'cjs',
        exports: 'named',
        sourcemap: !production,
      },
    ],
    plugins: [boundary('elevation'), ...plugins(false)],
  },
  {
    // `apexmaps.elevation.min.js`: the same module, registering itself, so a
    // script tag works before or after `apexmaps.min.js`.
    input: 'src/elevation.global.ts',
    output: { file: 'dist/apexmaps.elevation.min.js', format: 'iife', sourcemap: !production },
    plugins: [boundary('elevation'), ...plugins(false)],
  },
  {
    // The `apexmaps/wrappers` subpath: change detection for the framework
    // wrappers. A separate entry on purpose, so it costs the main bundle nothing
    // and a map-only consumer never loads it. It imports types alone, so the
    // output has no runtime imports; both formats exist because the React and
    // Vue wrappers each ship a CJS build whose `require` must resolve.
    input: 'src/wrappers/index.ts',
    output: [
      {
        file: 'dist/wrappers.esm.js',
        format: 'es',
        exports: 'named',
        sourcemap: !production,
      },
      {
        file: 'dist/wrappers.cjs',
        format: 'cjs',
        exports: 'named',
        sourcemap: !production,
      },
    ],
    plugins: plugins(false),
  },
]
