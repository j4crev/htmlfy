import {
  extractIgnoredBlocks,
  extractTextareaBlocks,
  isHtml,
  reinsertIgnoredBlocks,
  reinsertTextareaBlocks,
  transformOpeningTagRanges,
  validateConfig
} from "./utils.js"

const RE_BETWEEN_TAGS = />\s+</g
const RE_NL_TAB = /[\n\t]+/g
const RE_MULTI_SPACE = / {2,}/g
const RE_SPACE_GT = / >/g
const RE_LT_WS_SLASH = /<\s+\//g
const RE_LTSLASH_WS = /<\/\s+/g
const RE_SPACED_CLOSING = /<\s+\/|<\/\s+/
const RE_PADDED_ATTR = /=["']\s|\s["']/

/**
 * @param {string} str
 * @param {number} index
 * @returns {boolean}
 */
const isNonWhitespaceAt = (str, index) => {
  const code = str.charCodeAt(index)
  if (code <= 32) return false
  if (code < 128) return true
  return !/\s/.test(str[index])
}

/**
 * @param {string} str
 * @param {number} index
 * @returns {boolean}
 */
const isWhitespaceAt = (str, index) => {
  const code = str.charCodeAt(index)
  if (code <= 32) return code === 32 || (code >= 9 && code <= 13)
  if (code < 128) return false
  return /\s/.test(str[index])
}

/**
 * @param {number} code
 * @returns {boolean}
 */
const isMinifyAttrNameChar = (code) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 95 || code === 45

/**
 * Minify HTML using configuration already validated by the caller.
 *
 * @param {string} html
 * @param {import('htmlfy').Config} validated_config
 * @param {boolean} extract_ignored
 * @returns {string}
 */
const minifyHtml = (html, validated_config, extract_ignored) => {
  /** @type {Map<any,any> | undefined} */
  let ignore_map
  /** @type {Map<string,string> | undefined} */
  let textarea_map
  const ignore = validated_config.ignore.length > 0

  /* Extract ignored elements. Skipped if prettify has already ignored blocks. */
  if (extract_ignored && ignore) {
    const { html_with_markers, extracted_map } = extractIgnoredBlocks(html, validated_config.ignore)
    html = html_with_markers
    ignore_map = extracted_map
  }

  /* Keep textarea markup out of the general minification passes. */
  if (!validated_config.ignore.some(name => name.toLowerCase() === 'textarea') && /textarea/i.test(html)) {
    const { html_with_markers, extracted_map } = extractTextareaBlocks(html)
    html = html_with_markers
    textarea_map = extracted_map
  }

  /* All other minification. */
  // Remove whitespace between tags first so formatted inter-tag newlines/indents collapse in one pass.
  if (html.includes('>')) html = html.replace(RE_BETWEEN_TAGS, '><')

  // Remove any remaining newlines and tabs explicitly.
  if (html.includes('\n') || html.includes('\t')) html = html.replace(RE_NL_TAB, '')

  // Collapse any remaining multiple spaces to single spaces.
  if (html.includes('  ')) html = html.replace(RE_MULTI_SPACE, ' ')

  // Remove space before closing angle bracket (<tag > -> <tag>).
  if (html.includes(' >')) html = html.replace(RE_SPACE_GT, '>')

  // Remove leading space before tags except between text content and an opening tag (e.g., "text <a>").
  let pos = html.indexOf(' <')
  if (pos !== -1) {
    /** @type {string[] | null} */
    let chunks = null
    let last = 0
    while (pos !== -1) {
      const next = html.charCodeAt(pos + 2)
      const is_open_tag = (next >= 65 && next <= 90) || (next >= 97 && next <= 122)
      const keep = is_open_tag && pos > 0 && isNonWhitespaceAt(html, pos - 1)
      if (!keep) {
        if (chunks === null) chunks = []
        chunks.push(html.slice(last, pos))
        last = pos + 1
      }
      pos = html.indexOf(' <', pos + 2)
    }
    if (chunks !== null) {
      chunks.push(html.slice(last))
      html = chunks.join('')
    }
  }

  // Remove trailing space after tags except between a closing tag and text content (e.g., "</a> text").
  pos = html.indexOf('> ')
  if (pos !== -1) {
    /** @type {string[] | null} */
    let chunks = null
    let last = 0
    const len = html.length
    while (pos !== -1) {
      let keep = false
      if (pos + 2 < len && isNonWhitespaceAt(html, pos + 2)) {
        let j = pos - 1
        while (j >= 0) {
          const c = html.charCodeAt(j)
          if (
            (c >= 97 && c <= 122) ||
            (c >= 65 && c <= 90) ||
            (c >= 48 && c <= 57) ||
            c === 95 || c === 58 || c === 45
          ) {
            j--
          } else {
            break
          }
        }
        if (j >= 1 && j < pos - 1 && html.charCodeAt(j) === 47 && html.charCodeAt(j - 1) === 60) {
          const first = html.charCodeAt(j + 1)
          if ((first >= 65 && first <= 90) || (first >= 97 && first <= 122)) keep = true
        }
      }
      if (!keep) {
        if (chunks === null) chunks = []
        chunks.push(html.slice(last, pos + 1))
        last = pos + 2
      }
      pos = html.indexOf('> ', pos + 2)
    }
    if (chunks !== null) {
      chunks.push(html.slice(last))
      html = chunks.join('')
    }
  }

  // Remove whitespace immediately inside closing tag delimiters (< /tag>, </ tag>).
  // Do NOT strip spaces after `<` in opening positions (e.g. `< script >`) to avoid
  // turning harmless HTML5 plain text into live executable tags.
  if (RE_SPACED_CLOSING.test(html)) {
    html = html.replace(RE_LT_WS_SLASH, '</').replace(RE_LTSLASH_WS, '</')
  }

  // Trim spaces around unquoted equals signs inside opening tags only (`attr = "value"` -> `attr="value"`),
  // leaving visible text nodes and quoted attribute values untouched.
  if (html.includes(' = ')) {
    html = transformOpeningTagRanges(html, (content, start, end, name_end) => {
      const first_eq = content.indexOf(' = ', name_end)
      if (first_eq === -1 || first_eq + 2 >= end) return undefined
      /** @type {string[] | null} */
      let chunks = null
      let previous_end = start
      let quote = 0
      const limit = end - 1

      for (let i = name_end; i < limit; i++) {
        const c = content.charCodeAt(i)
        if (quote !== 0) {
          if (c === quote) quote = 0
          continue
        }
        if (c === 34 || c === 39) {
          quote = c
        } else if (c === 61 && i > name_end && content.charCodeAt(i - 1) === 32 && content.charCodeAt(i + 1) === 32) {
          if (chunks === null) chunks = []
          chunks.push(content.slice(previous_end, i - 1), '=')
          previous_end = i + 2
          i++
        }
      }

      if (chunks === null) return undefined
      chunks.push(content.slice(previous_end, end))
      return chunks.join('')
    })
  }

  // Trim whitespace inside quoted attribute values when any are padded.
  if (RE_PADDED_ATTR.test(html)) {
    html = transformOpeningTagRanges(html, (content, start, end, name_end) => {
      const limit = end - 1
      /** @type {string[] | null} */
      let chunks = null
      let previous_end = start
      let index = name_end

      while (index < limit) {
        while (index < limit && isWhitespaceAt(content, index)) index++

        const attribute_start = index
        while (index < limit && isMinifyAttrNameChar(content.charCodeAt(index))) index++
        if (index === attribute_start || content.charCodeAt(index) !== 61) {
          index++
          continue
        }

        const q = content.charCodeAt(index + 1)
        if (q !== 34 && q !== 39) {
          index++
          continue
        }

        const value_start = index + 2
        const value_end = content.indexOf(q === 34 ? '"' : "'", value_start)
        if (value_end === -1 || value_end >= end) break

        if (value_start < value_end && (isWhitespaceAt(content, value_start) || isWhitespaceAt(content, value_end - 1))) {
          const trimmed_value = content.slice(value_start, value_end).trim()
          if (chunks === null) chunks = []
          chunks.push(content.slice(previous_end, value_start), trimmed_value)
          previous_end = value_end
        }
        index = value_end + 1
      }

      if (chunks === null) return undefined
      chunks.push(content.slice(previous_end, end))
      return chunks.join('')
    })
  }

  // Final trim for the whole string
  html = html.trim()

  if (textarea_map) {
    html = reinsertTextareaBlocks(html, textarea_map)
  }

  /* Re-insert ignored elements. Skipped unless minify did the ignore. */
  if (ignore_map) {
    html = reinsertIgnoredBlocks(html, ignore_map)
  }

  return html
}

/**
 * Minify HTML that has already been checked and had ignored blocks extracted.
 *
 * @param {string} html
 * @param {import('htmlfy').Config} config
 * @returns {string}
 */
export const minifyKnownHtml = (html, config) => minifyHtml(html, config, false)

/**
 * Creates a single-line HTML string
 * by removing line returns, tabs, and relevant spaces.
 *
 * @param {string} html The HTML string to minify.
 * @param {import('htmlfy').UserConfig} [config] A user configuration object.
 * @returns {string} A minified HTML string.
 */
export const minify = (html, config) => {
  if (!isHtml(html)) return html
  return minifyHtml(html, validateConfig(config || {}), true)
}
