import { isHtml, isVoidTagAt } from "./utils.js"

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
    const c1 = html.charCodeAt(pos + 1)

    if (c1 === 47) {
      let ci = pos + 2
      while (ci < len) {
        const cc = html.charCodeAt(ci)
        if (cc === 62) {
          pos = html.indexOf('<', ci + 1)
          break
        }
        if (cc === 60) {
          pos = ci
          break
        }
        ci++
      }
      if (ci >= len) break
      continue
    }

    if (c1 === 33 && html.startsWith('<!--', pos)) {
      const comment_end = html.indexOf('-->', pos + 4)
      if (comment_end === -1) break
      pos = html.indexOf('<', comment_end + 3)
      continue
    }

    let quote = 0
    let end = -1
    let restart = -1
    for (let i = pos + 1; i < len; i++) {
      const c = html.charCodeAt(i)
      if (quote !== 0) {
        if (c === quote) quote = 0
        continue
      }
      if (c === 34 || c === 39) {
        quote = c
      } else if (c === 60) {
        restart = i
        break
      } else if (c === 62) {
        end = i
        break
      }
    }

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
      const is_void = name_len >= 2 && name_len <= 6 && isVoidTagAt(html, pos + 1, name_len)

      if (is_void) {
        if (html.charCodeAt(end - 1) !== 47) {
          if (chunks === null) chunks = []
          chunks.push(html.slice(last, end), ' />')
          last = end + 1
        }
      } else if (html.charCodeAt(end - 1) === 47) {
        const cut = end - 2 >= name_end && html.charCodeAt(end - 2) <= 32 ? end - 2 : end - 1
        if (chunks === null) chunks = []
        chunks.push(html.slice(last, cut), `></${html.slice(pos + 1, name_end)}>`)
        last = end + 1
      }
    }

    pos = html.indexOf('<', end + 1)
  }

  if (chunks === null) return html
  chunks.push(html.slice(last))
  return chunks.join('')
}
