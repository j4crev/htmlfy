import { VOID_ELEMENTS } from "./constants.js"
import { isHtml } from "./utils.js"

const VOID_ELEMENT_SET = new Set(VOID_ELEMENTS)
const SELF_CLOSE_REGEX = /[\s]?\/>/g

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

  const len = html.length
  /** @type {string[] | null} */
  let chunks = null
  let last = 0
  let pos = html.indexOf('<')

  while (pos !== -1) {
    const end = html.indexOf('>', pos + 1)
    if (end === -1) break

    const next_lt = html.indexOf('<', pos + 1)
    if (next_lt !== -1 && next_lt < end) {
      pos = next_lt
      continue
    }

    let name_end = pos + 1
    while (name_end < end && isClosifyNameChar(html.charCodeAt(name_end))) name_end++

    if (name_end > pos + 1) {
      const name_len = name_end - (pos + 1)
      const is_void = name_len >= 2 && name_len <= 6 && VOID_ELEMENT_SET.has(html.slice(pos + 1, name_end))

      if (is_void) {
        if (html.charCodeAt(end - 1) !== 47) {
          if (chunks === null) chunks = []
          chunks.push(html.slice(last, end), ' />')
          last = end + 1
        }
      } else if (html.charCodeAt(end - 1) === 47) {
        const name = html.slice(pos + 1, name_end)
        const tag = html.slice(pos, end + 1)
        const replaced = tag.replace(SELF_CLOSE_REGEX, `></${name}>`)
        if (chunks === null) chunks = []
        chunks.push(html.slice(last, pos), replaced)
        last = end + 1
      }
    }

    pos = html.indexOf('<', end + 1)
  }

  if (chunks === null) return html
  chunks.push(html.slice(last))
  return chunks.join('')
}
