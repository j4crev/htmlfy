import { expect, test } from 'vitest'
import { closify, entify, minify, prettify, trimify } from 'htmlfy'
import { dentify } from '../src/entify.js'
import {
  createConstants,
  finalProtectContent,
  isHtml,
  protectAttributes,
  setSelfClosing,
  unprotectAttributes,
  unprotectContent,
  unsetSelfClosing,
  validateConfig
} from '../src/utils.js'

// S1: XSS via textarea entity decoding
test('S1: textarea entities are not decoded into breakout markup', () => {
  const payload = '<textarea>&lt;/textarea&gt;&lt;script&gt;alert(1)&lt;/script&gt;</textarea>'
  expect(minify(payload)).toBe(payload)
  expect(prettify(payload)).toBe(payload)
})

// S2: Marker spoofing / content injection
test('S2: literal marker strings cannot spoof textarea or ignored block reinsertion', () => {
  const textareaSpoof = '<p>___HTMLFY_TEXTAREA_MARKER_0___</p><textarea>secret</textarea>'
  expect(minify(textareaSpoof)).toBe(textareaSpoof)

  const ignoreSpoof = '<p>___HTMLFY_SPECIAL_IGNORE_MARKER_0___</p><script>alert(1)</script>'
  expect(prettify(ignoreSpoof, { ignore: ['script'] })).toBe(
    '<p>___HTMLFY_SPECIAL_IGNORE_MARKER_0___</p>\n<script>alert(1)</script>'
  )

  const spaceSpoof = '<p>___MINIFY-PROTECTED-SPACE___</p>'
  expect(minify(spaceSpoof)).toBe(spaceSpoof)
})

// S3: Exponential ReDoS in setSelfClosing / void_element_regex
test('S3: setSelfClosing and prettify handle malformed void tags in linear time', () => {
  const payload = '<div></div><img' + ' '.repeat(2_000)
  const start = performance.now()
  expect(setSelfClosing(payload)).toBe(payload)
  expect(prettify(payload)).toContain('<div></div>')
  expect(performance.now() - start).toBeLessThan(200)

  const multiVoid = '<br><input type="text">'
  const constants = createConstants()
  expect(unsetSelfClosing(setSelfClosing(multiVoid, constants), constants)).toBe(multiVoid)
})

// S4: XSS when stripping comments containing > under strict: true
test('S4: strict comment stripping removes entire comment even when it contains >', () => {
  const html = '<div><!-- safe > <script>alert(1)</script> --></div>'
  expect(prettify(html, { strict: true })).toBe('<div></div>')
  expect(prettify(html)).toBe('<div>\n  <!-- safe><script>alert(1)</script> -->\n</div>')

  const unclosed = '<div><!-- unclosed > <script>alert(1)</script>'
  expect(prettify(unclosed, { strict: true })).toBe('<div>')
})

// S5: HTML5 mutation XSS (< tag > in text turned into live tags)
test('S5: minify and prettify do not turn spaced < tag > text into executable opening tags', () => {
  const html = '<p>Example: < img src=x onerror=alert(1) > and < script >alert(1)< /script ></p>'
  const minified = minify(html)
  expect(minified).not.toContain('<img')
  expect(minified).not.toContain('<script>')

  const prettified = prettify(html)
  expect(prettified).not.toContain('<img')
  expect(prettified).not.toContain('<script>')
})

// S6: Polynomial ReDoS in tag_wrap, entify, dentify
test('S6: unclosed tags and textareas stay linear time in prettify, entify, and dentify', () => {
  const start = performance.now()
  prettify('<div>' + 'a'.repeat(8_000) + '<span></span>', { tag_wrap: 40 })
  entify('<textarea>'.repeat(2_000) + 'x'.repeat(2_000), true)
  entify('<textarea ' + '"'.repeat(4_000), false)
  dentify('<textarea>'.repeat(2_000) + 'x'.repeat(2_000))
  expect(performance.now() - start).toBeLessThan(250)
})

// S7: Regex injection / ReDoS via trim and ignore_with
test('S7: regex metacharacters in trim and ignore_with are treated literally', () => {
  expect(() => trimify('<div>  hi  </div>', ['[unclosed'])).not.toThrow()
  expect(trimify('<my.el>  hi  </my.el><myxel>  keep  </myxel>', ['my.el'])).toBe(
    '<my.el>hi</my.el><myxel>  keep  </myxel>'
  )

  const start = performance.now()
  trimify('<' + 'a'.repeat(30) + '!>', ['(a+)+'])
  expect(performance.now() - start).toBeLessThan(100)

  const constants = createConstants('[unclosed(')
  const wrapped = '<div\n  a="1"\n>hi</div>'
  expect(unprotectAttributes(protectAttributes(wrapped, constants), constants)).toBe(wrapped)
  expect(unprotectContent(constants.CONTENT_IGNORE_PLACEHOLDER + 'nl!', constants)).toBe('\n')
  expect(() => prettify('<div a="1" b="2" c="3" d="4">hello world hello world</div>', {
    tag_wrap: 10,
    content_wrap: 5,
    ignore_with: '[unclosed('
  })).not.toThrow()
})

// S8: closify corrupting attributes containing > or />
test('S8: closify preserves quoted attributes containing > and />', () => {
  expect(closify('<div data-x="a/>b"></div>')).toBe('<div data-x="a/>b"></div>')
  expect(closify('<input title="a > b">')).toBe('<input title="a > b" />')
  expect(closify('<div title="a > b" />')).toBe('<div title="a > b"></div>')
  expect(closify('<BR>')).toBe('<BR />')
})

// S9: validateConfig hardening & prototype safety
test('S9: validateConfig rejects invalid/falsy values and ignores unknown/proto keys', () => {
  const malicious = JSON.parse('{"tab_size": 2, "__proto__": {"polluted": true}, "extra": null}')
  const cfg = validateConfig(malicious)
  expect(Object.getPrototypeOf(cfg)).toBe(Object.prototype)
  expect(/** @type {any} */ (cfg).polluted).toBeUndefined()
  expect(/** @type {any} */ ({}).polluted).toBeUndefined()

  expect(() => validateConfig(/** @type {any} */ (null))).toThrow('Config must be an object.')
  expect(() => validateConfig(/** @type {any} */ ([]))).toThrow('Config must be an object.')
  expect(() => validateConfig({ tab_size: 0 })).toThrow('Tab size out of range')
  expect(() => validateConfig(/** @type {any} */ ({ tab_size: '' }))).toThrow('tab_size must be a number')
  expect(() => validateConfig({ tab_size: Number.NaN })).toThrow('not safe')
  expect(() => validateConfig({ content_wrap: -1 })).toThrow('non-negative finite number')
  expect(() => validateConfig({ tag_wrap: Number.POSITIVE_INFINITY })).toThrow('non-negative finite number')
})

// B1: HTML comments containing apostrophes
test('B1: apostrophes inside HTML comments do not break isHtml or prettify', () => {
  const html = `<!-- don't break --><div title="<b>hi</b>">ok</div>`
  expect(isHtml(html)).toBe(true)
  expect(prettify(html)).toBe(`<!-- don't break -->\n<div title="<b>hi</b>">ok</div>`)
})

// B2: Case-insensitive DOCTYPE, void elements, textarea, ignore
test('B2: uppercase DOCTYPE, void elements, textarea, and ignore tags are handled case-insensitively', () => {
  expect(prettify('<!DOCTYPE html><html><body><BR><IMG src="x.png"><p>hi</p></body></html>')).toBe(
    `<!DOCTYPE html>\n<html>\n  <body>\n    <BR>\n    <IMG src="x.png">\n    <p>hi</p>\n  </body>\n</html>`
  )
  expect(minify('<TEXTAREA>a   b</TEXTAREA>')).toBe('<TEXTAREA>a b</TEXTAREA>')
  expect(prettify('<PRE>  keep   spaces  </PRE>', { ignore: ['pre'] })).toBe('<PRE>  keep   spaces  </PRE>')
})

// B3: finalProtectContent uses custom constants placeholder
test('B3: finalProtectContent respects custom constants placeholder', () => {
  const constants = createConstants('CUSTOM[1]')
  const sample = `<p>\n  hello\n</p>`
  expect(() => finalProtectContent(sample, constants)).not.toThrow()
})

// B4: entify closing tag regex and attribute preservation
test('B4: entify handles spaced closing tags and preserves attributes containing < or >', () => {
  expect(entify('<textarea title="a > b">a > b</textarea>')).toBe(
    '<textarea title="a > b">a&nbsp;&gt;&nbsp;b</textarea>'
  )
  expect(entify('<textarea title="a < b">a < b</textarea>')).toBe(
    '<textarea title="a < b">a&nbsp;&lt;&nbsp;b</textarea>'
  )
  expect(entify('<textarea>a > b< /textarea>')).toBe(
    '<textarea>a&nbsp;&gt;&nbsp;b< /textarea>'
  )
  expect(entify('<textarea>a > b<ssss/textarea>')).toBe(
    '<textarea>a > b<ssss/textarea>'
  )
})

// B5: Self-closing ignored tags
test('B5: self-closing ignored tags do not swallow subsequent HTML', () => {
  expect(prettify('<div><pre /><p>important</p><pre>real</pre></div>', { ignore: ['pre'] })).toBe(
    '<div>\n  <pre />\n  <p>important</p>\n  <pre>real</pre>\n</div>'
  )
})

// B6: Leading punctuation token
test('B6: leading punctuation before first element is not dropped', () => {
  expect(prettify('!<div>hi</div>')).toBe('!\n<div>hi</div>')
})

// B7: strict mode only strips /> on void elements
test('B7: strict mode preserves SVG self-closing tags and /> in text while stripping void />', () => {
  expect(prettify('<svg><path d="M0 0" /></svg><br /><p>a/>b</p>', { strict: true })).toBe(
    '<svg>\n  <path d="M0 0" />\n</svg>\n<br>\n<p>a/>b</p>'
  )
})

// B8: minify preserves = in text nodes and quoted attributes
test('B8: minify only trims spaces around unquoted attribute equals signs', () => {
  expect(minify('<p>1 + 1 = 2</p><div id = "a" title="x = y">ok</div>')).toBe(
    '<p>1 + 1 = 2</p><div id="a" title="x = y">ok</div>'
  )
})
