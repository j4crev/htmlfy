import { VOID_ELEMENTS } from "./constants.js"
import { isHtml } from "./utils.js"

const VOID_ELEMENT_SET = new Set(VOID_ELEMENTS)

/**
 * @param {number} code
 * @returns {boolean}
 */
const isClosifyNameChar = (code) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 45 || code === 58

/**
 * Find the closing '>' of a tag starting at `start`, ignoring '>' inside quoted attributes.
 * Returns -1 if unclosed or interrupted by an unquoted '<'.
 *
 * @param {string} html
 * @param {number} start
 * @returns {{ end: number, restart: number }}
 */
const findTagEnd = (html, start) => {
  const len = html.length
  let quote = 0

  for (let i = start + 1; i < len; i++) {
    const c = html.charCodeAt(i)
    if (quote !== 0) {
      if (c === quote) quote = 0
      continue
    }
    if (c === 34 || c === 39) {
      quote = c
    } else if (c === 60) {
      return { end: -1, restart: i }
    } else if (c === 62) {
      return { end: i, restart: -1 }
    }
  }

  return { end: -1, restart: -1 }
}

/**
 * Ensure void elements are "self-closing".
 * Also transforms self-closing, non-void elements
 * into opening/closing elements.
 * 
 * @param {string} html The HTML string to evaluate.
 * @returns {string}
 * @example <br> => <br />
 * @example <form /> => <form></form>
 */
export const closify = (html) => {
  if (!isHtml(html)) return html

  /** @type {string[] | null} */
  let chunks = null
  let last = 0
  let pos = html.indexOf('<')

  while (pos !== -1) {
    if (html.startsWith('<!--', pos)) {
      const comment_end = html.indexOf('-->', pos + 4)
      if (comment_end === -1) break
      pos = html.indexOf('<', comment_end + 3)
      continue
    }

    const { end, restart } = findTagEnd(html, pos)
    if (end === -1) {
      if (restart !== -1) {
        pos = restart
        continue
      }
      break
    }

    let name_end = pos + 1
    while (name_end < end && isClosifyNameChar(html.charCodeAt(name_end))) name_end++

    if (name_end > pos + 1) {
      const name_len = name_end - (pos + 1)
      const name = html.slice(pos + 1, name_end)
      const is_void = name_len >= 2 && name_len <= 6 && VOID_ELEMENT_SET.has(name.toLowerCase())

      if (is_void) {
        if (html.charCodeAt(end - 1) !== 47) {
          if (chunks === null) chunks = []
          chunks.push(html.slice(last, end), ' />')
          last = end + 1
        }
      } else if (html.charCodeAt(end - 1) === 47) {
        const cut = end - 2 >= name_end && html.charCodeAt(end - 2) <= 32 ? end - 2 : end - 1
        if (chunks === null) chunks = []
        chunks.push(html.slice(last, cut), `></${name}>`)
        last = end + 1
      }
    }

    pos = html.indexOf('<', end + 1)
  }

  if (chunks === null) return html
  chunks.push(html.slice(last))
  return chunks.join('')
}
