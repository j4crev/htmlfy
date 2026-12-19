const OPEN_TEXTAREA_RE = /<\s*textarea(?:\s(?:[^>"']|"[^"]*"|'[^']*')*|\s*)>/gi
const CLOSE_TEXTAREA_RE = /<\s*\/\s*textarea\s*>/gi

/**
 * Encode special characters inside a textarea body in a single charCode pass.
 *
 * @param {string} content
 * @returns {string}
 */
const entifyContent = (content) => {
  const len = content.length
  /** @type {string[] | null} */
  let parts = null
  let last = 0

  for (let i = 0; i < len; i++) {
    const c = content.charCodeAt(i)
    let rep
    if (c === 32) {
      let run_end = i + 1
      while (run_end < len && content.charCodeAt(run_end) === 32) run_end++
      const count = run_end - i
      rep = count === 1 ? '&nbsp;' : '&nbsp;'.repeat(count)
      if (parts === null && i === 0 && run_end === len) return rep
      if (parts === null) parts = []
      if (i > last) parts.push(content.slice(last, i))
      parts.push(rep)
      i = run_end - 1
      last = run_end
      continue
    } else if (c === 10) rep = '&#10;'
    else if (c === 13) rep = '&#13;'
    else if (c === 60) rep = '&lt;'
    else if (c === 62) rep = '&gt;'
    else if (c === 34) rep = '&quot;'
    else if (c === 39) rep = '&apos;'
    else if (c < 32 ? (c === 9 || c === 11 || c === 12) : (c >= 160 && /\s/.test(content[i]))) rep = '&nbsp;'
    else continue

    if (parts === null) parts = []
    if (i > last) parts.push(content.slice(last, i))
    parts.push(rep)
    last = i + 1
  }

  if (parts === null) return content
  if (last < len) parts.push(content.slice(last))
  return parts.join('')
}

/**
 * Minify an opening or closing textarea tag.
 *
 * @param {string} tag
 * @returns {string}
 */
const minifyTextareaTag = (tag) => tag
  .replace(/\s+/g, ' ')
  .replace(/\s>/g, '>')
  .replace(/>\s/g, '>')
  .replace(/\s</g, '<')
  .replace(/<\s/g, '<')
  .replace(/<\/\s/g, '</')
  .replace(/class=["']\s/g, (match) => match.replace(/\s/g, ''))
  .replace(/(class=.*)\s(["'])/g, '$1$2')

/**
 * Enforce entity characters for textarea content.
 * To also minifiy tags, pass `minify` as `true`.
 * 
 * @param {string} html The HTML string to evaluate.
 * @param {boolean} [minify] Minifies the textarea tags themselves. 
 * Defaults to `false`. We recommend a value of `true` if you're running `entify()` 
 * as a standalone function.
 * @returns {string}
 * @example <textarea>3 > 2</textarea> => <textarea>3&nbsp;&gt;&nbsp;2</textarea>
 * @example With minify.
 * <textarea  >3 > 2</textarea> => <textarea>3&nbsp;&gt;&nbsp;2</textarea>
 */
export const entify = (html, minify = false) => {
  if (!/textarea/i.test(html)) return html

  OPEN_TEXTAREA_RE.lastIndex = 0

  /** @type {string[] | null} */
  let chunks = null
  let previous_end = 0
  let open_match

  while ((open_match = OPEN_TEXTAREA_RE.exec(html)) !== null) {
    const content_start = OPEN_TEXTAREA_RE.lastIndex
    CLOSE_TEXTAREA_RE.lastIndex = content_start
    const close_match = CLOSE_TEXTAREA_RE.exec(html)
    if (close_match === null) break

    const close_start = close_match.index
    const close_end = CLOSE_TEXTAREA_RE.lastIndex
    const open_tag = minify ? minifyTextareaTag(open_match[0]) : open_match[0]
    const close_tag = minify ? minifyTextareaTag(close_match[0]) : close_match[0]
    const body = entifyContent(html.slice(content_start, close_start))

    if (chunks === null) chunks = []
    chunks.push(html.slice(previous_end, open_match.index), open_tag, body, close_tag)
    previous_end = close_end
    OPEN_TEXTAREA_RE.lastIndex = close_end
  }

  if (chunks === null) return html
  chunks.push(html.slice(previous_end))
  return chunks.join('')
}

const DENTIFY_OPEN_RE = /<textarea[^>]*>/g
const DENTIFY_CLOSE_RE = /<\/textarea>/g

/**
 * Remove entity characters for textarea content.
 * Currently internal use only.
 * 
 * @param {string} html The HTML string to evaluate.
 * @returns {string}
 * @example <textarea>3&nbsp;&gt;&nbsp;2</textarea> => <textarea>3 > 2</textarea>
 */
export const dentify = (html) => {
  if (!html.includes('<textarea')) return html

  DENTIFY_OPEN_RE.lastIndex = 0
  /** @type {string[] | null} */
  let chunks = null
  let previous_end = 0
  let open_match

  while ((open_match = DENTIFY_OPEN_RE.exec(html)) !== null) {
    const content_start = DENTIFY_OPEN_RE.lastIndex
    DENTIFY_CLOSE_RE.lastIndex = content_start
    const close_match = DENTIFY_CLOSE_RE.exec(html)
    if (close_match === null) break

    const close_start = close_match.index
    const close_end = DENTIFY_CLOSE_RE.lastIndex
    let body = html.slice(content_start, close_start)
    if (body.includes('&')) {
      body = body
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#10;/g, '\n')
        .replace(/&#13;/g, '\r')
        .replace(/&nbsp;/g, ' ')
    }
    body = body.replace(/\s+/g, ' ')

    if (chunks === null) chunks = []
    chunks.push(html.slice(previous_end, content_start), body, close_match[0])
    previous_end = close_end
    DENTIFY_OPEN_RE.lastIndex = close_end
  }

  if (chunks === null) return html
  chunks.push(html.slice(previous_end))
  return chunks.join('')
}
