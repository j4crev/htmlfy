import { minifyKnownHtml } from './minify.js'
import { 
  createConstants,
  eqLowerAt,
  extractIgnoredBlocks,
  isAsciiLetter,
  isHtml, 
  isVoidTagAt,
  reinsertIgnoredBlocks, 
  setIgnoreAttribute, 
  trimify, 
  unsetIgnoreAttribute, 
  validateConfig, 
  wordWrap
} from './utils.js'

const TOKEN_CLOSING = 1
const TOKEN_COMMENT = 2
const TOKEN_DOCTYPE = 4
const TOKEN_IGNORED = 8
const TOKEN_SELF_CLOSING = 16
const TOKEN_INLINE = 64
const TOKEN_NO_INDENT_PREV = TOKEN_DOCTYPE | TOKEN_COMMENT | TOKEN_SELF_CLOSING | TOKEN_CLOSING | TOKEN_INLINE

/**
 * Matches ASCII characters valid in tag names for inline empty-pair collapsing.
 *
 * @param {number} code
 * @returns {boolean}
 */
const isEmptyPairNameChar = (code) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 95 || code === 58 || code === 46 || code === 45

/**
 * Matches attribute name characters previously matched by ATTRIBUTE_REGEX.
 *
 * @param {number} code
 * @returns {boolean}
 */
const isAttrNameChar = (code) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  code === 58 || code === 64 || code === 35 || code === 42 ||
  code === 63 || code === 36 || code === 40 || code === 41 ||
  code === 91 || code === 93 || code === 46 || code === 45

/**
 * Check whether html.slice(start, end) contains visible (non-whitespace) text.
 *
 * @param {string} html
 * @param {number} start
 * @param {number} end
 * @returns {boolean}
 */
const hasVisibleText = (html, start, end) => {
  let has_non_ascii = false
  for (let i = start; i < end; i++) {
    const code = html.charCodeAt(i)
    if (code > 32) {
      if (code >= 128) {
        has_non_ascii = true
      } else {
        return true
      }
    }
  }
  return has_non_ascii && html.slice(start, end).trim().length > 0
}

/**
 * Check whether a text slice contains at least one character matching /[^><\/\s]/.
 *
 * @param {string} value
 * @param {number} start
 * @param {number} end
 * @returns {boolean}
 */
const hasInlineTextContent = (value, start, end) => {
  for (let i = start; i < end; i++) {
    const code = value.charCodeAt(i)
    if (code > 32 && code !== 60 && code !== 62 && code !== 47) {
      if (code < 128) return true
      return /[^><\/\s]/.test(value.slice(start, end))
    }
  }
  return false
}

/**
 * Wrap opening or self-closing tag attributes in linear time without regex backtracking.
 *
 * @param {string} tag
 * @param {string} padding
 * @param {string} step
 * @returns {string}
 */
const wrapTagAttributes = (tag, padding, step) => {
  const len = tag.length
  const gt = tag.charCodeAt(len - 1) === 62 ? len - 1 : len
  const inner_padding = padding + step
  let out = ''
  let first_attribute_start = -1
  let last_attribute_end = -1
  let i = 1

  while (i < gt) {
    const c = tag.charCodeAt(i)
    if (c <= 32 || c === 47) break
    i++
  }

  while (i < gt) {
    if (tag.charCodeAt(i) <= 32) {
      const ws_start = i
      while (i < gt && tag.charCodeAt(i) <= 32) i++
      if (i < gt && isAttrNameChar(tag.charCodeAt(i))) {
        const attr_start = i
        while (i < gt && isAttrNameChar(tag.charCodeAt(i))) i++
        if (i + 1 < gt && tag.charCodeAt(i) === 61 && tag.charCodeAt(i + 1) === 34) {
          const close_quote = tag.indexOf('"', i + 2)
          if (close_quote !== -1 && close_quote < gt) i = close_quote + 1
        }
        if (first_attribute_start === -1) {
          first_attribute_start = ws_start
          out = padding + tag.slice(0, first_attribute_start)
        }
        out += '\n' + inner_padding + tag.slice(attr_start, i)
        last_attribute_end = i
        continue
      }
    }
    i++
  }

  if (first_attribute_start === -1) return padding + tag
  let closing_start = last_attribute_end
  while (closing_start < len && tag.charCodeAt(closing_start) <= 32) closing_start++
  return out + '\n' + padding + tag.slice(closing_start)
}

/**
 * Tokenize, collapse simple inline pairs, and indent HTML in a single pass
 * without allocating intermediate token objects.
 *
 * @param {string} html
 * @param {import('htmlfy').Config} config
 * @param {Map<string,string>} [ignore_map]
 * @returns {string}
 */
const formatHtml = (html, config, ignore_map) => {
  const step = ' '.repeat(config.tab_size)
  const tag_wrap = config.tag_wrap
  const content_wrap = config.content_wrap
  const strict = config.strict
  const has_ignore_map = ignore_map !== undefined && ignore_map.size > 0
  const len = html.length

  /** @type {string[]} */
  const indent_cache = ['']
  let out = ''
  let has_line = false
  let indent_level = 0
  let prev_no_indent = false
  let is_first = true
  let pos = 0

  while (pos < len) {
    let is_text = false
    let start = pos
    let end = pos
    let flags = 0
    let tail = ''

    if (html.charCodeAt(pos) === 60) {
      if (html.charCodeAt(pos + 1) === 33 && html.startsWith('<!--', pos)) {
        const comment_end = html.indexOf('-->', pos + 4)
        end = comment_end === -1 ? len : comment_end + 3
        pos = end
        if (strict) continue
        flags = TOKEN_COMMENT
      } else {
        const gt = html.indexOf('>', pos + 1)
        if (gt === -1 || gt === pos + 1) {
          pos++
          continue
        }
        end = gt + 1
        const c1 = html.charCodeAt(pos + 1)

        if (c1 === 47) {
          flags = TOKEN_CLOSING
        } else if (c1 === 33) {
          if (eqLowerAt(html, pos, '<!doctype')) flags = TOKEN_DOCTYPE
        } else if (html.charCodeAt(gt - 1) === 47) {
          flags = TOKEN_SELF_CLOSING
        } else {
          let name_end = pos + 1
          while (name_end < gt) {
            const code = html.charCodeAt(name_end)
            if (code <= 32 || code === 47) break
            name_end++
          }
          const name_len = name_end - (pos + 1)
          if (name_len >= 2 && name_len <= 6 && isVoidTagAt(html, pos + 1, name_len)) {
            flags = TOKEN_SELF_CLOSING
          }
        }
        pos = end
      }
    } else {
      is_text = true
      const next = html.indexOf('<', pos)
      end = next === -1 ? len : next
      pos = end
      if (!hasVisibleText(html, start, end)) continue
    }

    // Inline lookahead directly on the input string for simple opening/text/closing pairs.
    let collapsed = false
    if (!is_text && flags === 0 && pos < len) {
      let la = pos
      let t_start = -1
      let t_end = -1

      if (strict) {
        while (la < len && html.charCodeAt(la) === 60 && html.charCodeAt(la + 1) === 33 && html.startsWith('<!--', la)) {
          const ce = html.indexOf('-->', la + 4)
          la = ce === -1 ? len : ce + 3
        }
      }

      if (la < len && html.charCodeAt(la) !== 60) {
        const next_lt = html.indexOf('<', la)
        if (next_lt !== -1) {
          if (hasVisibleText(html, la, next_lt)) {
            t_start = la
            t_end = next_lt
          }
          la = next_lt
        }
      }

      if (strict) {
        while (la < len && html.charCodeAt(la) === 60 && html.charCodeAt(la + 1) === 33 && html.startsWith('<!--', la)) {
          const ce = html.indexOf('-->', la + 4)
          la = ce === -1 ? len : ce + 3
        }
      }

      if (la < len && html.charCodeAt(la) === 60 && html.charCodeAt(la + 1) === 47) {
        const cgt = html.indexOf('>', la + 2)
        if (cgt !== -1) {
          const name_len = cgt - (la + 2)
          if (name_len > 0 && end - start >= name_len + 2) {
            const after = html.charCodeAt(start + 1 + name_len)
            if (after === 62 || after <= 32) {
              let matched = true
              let valid_empty_name = true

              for (let k = 0; k < name_len; k++) {
                const code = html.charCodeAt(start + 1 + k)
                if (code !== html.charCodeAt(la + 2 + k) || code <= 32 || code === 62) {
                  matched = false
                  break
                }
                if (valid_empty_name && !isEmptyPairNameChar(code)) {
                  valid_empty_name = false
                }
              }

              if (matched) {
                const has_text = t_start !== -1
                const empty_pair = !has_text && valid_empty_name
                let text_pair = false

                if (has_text) {
                  let blocked_by_wrap = false
                  if (content_wrap > 0 && t_end - t_start >= content_wrap) {
                    const t_ignored = has_ignore_map &&
                      html.charCodeAt(t_start) === 95 &&
                      ignore_map.has(html.slice(t_start, t_end))
                    blocked_by_wrap = !t_ignored
                  }
                  text_pair = !blocked_by_wrap && hasInlineTextContent(html, t_start, t_end)
                }

                if (empty_pair || text_pair) {
                  const open_len = end - start
                  if (tag_wrap > 0 && open_len > tag_wrap) {
                    tail = (text_pair ? html.slice(t_start, t_end).trim() : '') + html.slice(la, cgt + 1)
                  } else if (
                    (!has_text && la === end) ||
                    (text_pair && t_start === end && t_end === la &&
                      html.charCodeAt(t_start) > 32 && html.charCodeAt(t_end - 1) > 32 &&
                      html.charCodeAt(t_start) < 128 && html.charCodeAt(t_end - 1) < 128)
                  ) {
                    end = cgt + 1
                  } else {
                    tail = (text_pair ? html.slice(t_start, t_end).trim() : '') + html.slice(la, cgt + 1)
                  }
                  flags = TOKEN_INLINE
                  pos = cgt + 1
                  collapsed = true
                }
              }
            }
          }
        }
      }
    }

    let subtrahend = 0
    indent_level++
    if (is_first) {
      subtrahend++
      is_first = false
    }
    if (flags & TOKEN_CLOSING) subtrahend++
    if (prev_no_indent) subtrahend++

    const current_indent_level = indent_level > subtrahend ? indent_level - subtrahend : 0
    indent_level = current_indent_level
    prev_no_indent = is_text || (flags & TOKEN_NO_INDENT_PREV) !== 0

    let current_line_value = html.slice(start, end)

    if (is_text && has_line) {
      const c0 = current_line_value.charCodeAt(0)
      if (c0 === 33 || c0 === 44 || c0 === 59 || c0 === 46) {
        if (current_line_value.length === 1) {
          out += current_line_value
          continue
        }
        out += current_line_value[0]
        current_line_value = current_line_value.slice(1).trim()
        if (current_line_value.length === 0) continue
      }
    }

    if (is_text && has_ignore_map && current_line_value.charCodeAt(0) === 95 && ignore_map.has(current_line_value)) {
      out = has_line ? out + '\n' + current_line_value : current_line_value
      has_line = true
      continue
    }

    let padding = indent_cache[current_indent_level]
    if (padding === undefined) {
      padding = step.repeat(current_indent_level)
      indent_cache[current_indent_level] = padding
    }

    let result = current_line_value

    /* Under strict mode, strip self-closing slash only on void elements. */
    if (strict && (flags & TOKEN_SELF_CLOSING) && result.endsWith('/>')) {
      let name_end = 1
      const rlen = result.length
      while (name_end < rlen) {
        const c = result.charCodeAt(name_end)
        if (
          (c >= 97 && c <= 122) ||
          (c >= 65 && c <= 90) ||
          c === 95 || c === 58 || c === 45
        ) {
          name_end++
        } else {
          break
        }
      }
      const name_len = name_end - 1
      if (name_len >= 2 && name_len <= 6 && isVoidTagAt(result, 1, name_len)) {
        const cut = rlen >= 3 && result.charCodeAt(rlen - 3) <= 32
          ? rlen - 3
          : rlen - 2
        result = result.slice(0, cut) + '>'
      }
    }

    if (is_text && content_wrap > 0 && result.length >= content_wrap) {
      result = wordWrap(result, content_wrap, padding)
    } else if (
      !is_text &&
      tag_wrap > 0 &&
      !(flags & (TOKEN_CLOSING | TOKEN_COMMENT | TOKEN_DOCTYPE)) &&
      (!collapsed || tail !== '') &&
      result.length > tag_wrap &&
      isAsciiLetter(result.charCodeAt(1))
    ) {
      result = wrapTagAttributes(result, padding, step) + tail
    } else {
      result = tail === '' ? padding + result : padding + result + tail
    }

    out = has_line ? out + '\n' + result : result
    has_line = true
  }

  if (out.startsWith('\n')) out = out.substring(1)
  if (out.endsWith('\n')) out = out.substring(0, out.length - 1)

  return out
}

/**
 * Format HTML with line returns and indentations.
 * 
 * @param {string} html The HTML string to prettify.
 * @param {import('htmlfy').UserConfig} [config] A user configuration object.
 * @returns {string} A well-formed HTML string.
 */
export const prettify = (html, config) => {
  /* Return content as-is if it does not contain any HTML elements. */
  if (!isHtml(html)) return html

  const validated_config = validateConfig(config || {})
  const constants = createConstants(validated_config.ignore_with)

  const ignore = validated_config.ignore.length > 0

  /** @type {Map<string,string> | undefined} */
  let ignore_map

  /* Allows you to trimify before ignoring. */
  if (validated_config.trim.length > 0) html = trimify(html, validated_config.trim)

  /* Extract ignored elements. */
  if (ignore) {
    const { html_with_markers, extracted_map } = extractIgnoredBlocks(html, validated_config.ignore)
    html = html_with_markers
    ignore_map = extracted_map
  }

  /* Preserve html text within attribute values. */
  const before_ignore_attributes = html
  html = setIgnoreAttribute(html, constants)
  const has_ignored_attributes = html !== before_ignore_attributes

  html = minifyKnownHtml(html, validated_config)
  html = formatHtml(html, validated_config, ignore_map)

  /* Revert html text within attribute values. */
  if (has_ignored_attributes) html = unsetIgnoreAttribute(html, constants)

  /* Re-insert ignored elements. */
  if (ignore_map) {
    html = reinsertIgnoredBlocks(html, ignore_map)
  }

  return html
}
