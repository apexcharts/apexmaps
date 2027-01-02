import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'

import { minifyCss } from '../scripts/minify-css.mjs'

/**
 * The stylesheet copy inlined into each JS bundle is minified (whitespace and
 * comments only); `dist/apexmaps.css` is not. A minifier that changes a rule
 * changes how every map looks, so this pins what must survive byte for byte,
 * and then proves on the real sheets that no rule, selector or value changed.
 */

const SHEETS = ['src/ApexMaps.css', 'src/story/story.css', 'src/elevation/elevation.css']

function read(file: string): string {
  return readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8')
}

describe('minifyCss', () => {
  it('keeps strings byte for byte, whatever they hold', () => {
    const out = minifyCss('.a::before {\n  content: "a; b } /* c */";\n}\n')
    expect(out).toContain('content:"a; b } /* c */"')
  })

  it('keeps url() values, quoted or not', () => {
    const data = "url(data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>)"
    expect(minifyCss(`.a { background: ${data}; }`)).toContain(data)
    // Written without quotes, with the space escaped: the same URL.
    const spaced = minifyCss('.a { background: url("a b.png"); }')
    expect(spaced).toMatch(/url\((?:"a b\.png"|a\\ b\.png)\)/)
  })

  it('keeps custom property values as written, empty ones too', () => {
    const out = minifyCss(
      '.a {\n  --x: var(--y, 0 4px 16px rgba(15, 23, 42, .14));\n  --empty: ;\n}',
    )
    expect(out).toContain('--x: var(--y, 0 4px 16px rgba(15, 23, 42, .14))')
    expect(out).toContain('--empty:')
  })

  it('keeps the spaces round binary + and - in calc()', () => {
    const out = minifyCss('.a { width: calc(100% - 4px); margin: calc(1px + var(--a) * -1); }')
    expect(out).toContain('calc(100% - 4px)')
    expect(out).toContain('calc(1px + var(--a) * -1)')
  })

  it('keeps @media and @supports conditions', () => {
    const media = minifyCss(
      '@media (prefers-reduced-motion: reduce) and (min-width: 600px) { .a { transition: none; } }',
    )
    expect(media.replace(/\s+/g, '')).toContain(
      '@media(prefers-reduced-motion:reduce)and(min-width:600px)',
    )
    // `and` stays a keyword: never glued to the parenthesis after it, which
    // would read as a function.
    expect(media).not.toMatch(/and\(/)
    const supports = minifyCss('@supports not (inset: 0) { .a { top: 0; } }')
    expect(supports).toContain('@supports not (inset: 0)')
  })

  it('keeps attribute selectors matching what they matched', () => {
    const css =
      ".a[aria-disabled='true'], .b[data-x=\"a b\"], .c[aria-current='step'] { color: red; }"
    const out = minifyCss(css)
    const doc = new JSDOM(
      '<div class="a" aria-disabled="true"></div><div class="b" data-x="a b"></div><div class="c" aria-current="step"></div><div class="a"></div>',
    ).window.document
    const selector = out.slice(0, out.indexOf('{'))
    expect(doc.querySelectorAll(selector).length).toBe(3)
    expect(out).toContain('[data-x="a b"]')
  })

  it('keeps @keyframes, :not(), :focus-visible and :scope >', () => {
    const out = minifyCss(
      '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }\n' +
        '.a:not(.b, .c):focus-visible { outline: 1px solid; }\n:scope > .d { color: red; }',
    )
    expect(out).toContain(
      '@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}',
    )
    expect(out).toContain(':not(.b,.c):focus-visible')
    expect(out).toContain(':scope>.d')
  })

  /** Every rule of a sheet as parsed by jsdom, one string each, in order. */
  function flatten(css: string): string[] {
    const { document } = new JSDOM('<!doctype html><html><head></head><body></body></html>').window
    const style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
    const out: string[] = []
    const walk = (rules: CSSRuleList, context: string) => {
      for (const rule of Array.from(rules)) {
        const r = rule as CSSRule & {
          selectorText?: string
          style?: CSSStyleDeclaration
          cssRules?: CSSRuleList
          media?: MediaList
          conditionText?: string
          name?: string
          keyText?: string
        }
        if (r.style && r.selectorText !== undefined) {
          out.push(`${context} > ${selector(r.selectorText)} {${declarations(r.style)}}`)
        } else if (r.style && r.keyText !== undefined) {
          out.push(`${context} > ${r.keyText} {${declarations(r.style)}}`)
        } else if (r.media && r.cssRules) {
          walk(r.cssRules, `${context} @media ${media(r.media.mediaText)}`)
        } else if (r.name !== undefined && r.cssRules) {
          walk(r.cssRules, `${context} @keyframes ${r.name}`)
        } else if (r.conditionText !== undefined && r.cssRules) {
          walk(r.cssRules, `${context} @supports ${media(r.conditionText)}`)
        } else {
          out.push(`${context} > ${collapse(r.cssText)}`)
        }
      }
    }
    walk(style.sheet!.cssRules, '')
    return out
  }

  const collapse = (s: string) => s.replace(/\s+/g, ' ').trim()
  /** Whitespace round combinators and commas, and quotes round attribute values without spaces. */
  const selector = (s: string) =>
    collapse(s)
      .replace(/\s*([>+~,])\s*/g, '$1')
      .replace(/=(["'])([^"'\s]*)\1\]/g, '=$2]')
  const media = (s: string) => collapse(s).replace(/:\s+/g, ':')
  /**
   * A declaration value, with whitespace after a list comma dropped
   * (`a, b` and `a,b` are the same list). Never inside a quoted string, where
   * every byte counts.
   */
  const value = (s: string) =>
    collapse(s)
      .split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/)
      .map((part, i) => (i % 2 ? part : part.replace(/\s*,\s*/g, ',')))
      .join('')
  const declarations = (style: CSSStyleDeclaration) => {
    const parts: string[] = []
    for (let i = 0; i < style.length; i++) {
      const name = style.item(i)
      const priority = style.getPropertyPriority(name)
      parts.push(
        `${name}:${value(style.getPropertyValue(name))}${priority ? ` !${priority}` : ''};`,
      )
    }
    return parts.join('')
  }

  for (const file of SHEETS) {
    it(`leaves every rule of ${file} as it was`, () => {
      const css = read(file)
      const before = flatten(css)
      const after = flatten(minifyCss(css))
      expect(after.length).toBe(before.length)
      for (let i = 0; i < before.length; i++) expect(after[i]).toBe(before[i])
      expect(minifyCss(css)).not.toContain('/*')
    })

    it(`is idempotent on ${file}`, () => {
      const once = minifyCss(read(file))
      expect(minifyCss(once)).toBe(once)
    })
  }

  it('finds the whole core sheet', () => {
    // Guards the equivalence test above against a parser that reads nothing.
    expect(flatten(read('src/ApexMaps.css')).length).toBeGreaterThan(100)
  })
})
