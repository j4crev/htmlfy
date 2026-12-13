import { minifyKnownHtml } from './minify.js'
import { 
  createConstants,
  extractIgnoredBlocks,
  isHtml, 
  reinsertIgnoredBlocks, 
  setIgnoreAttribute, 
  trimify, 
  unsetIgnoreAttribute, 
  validateConfig, 
  wordWrap
} from './utils.js'
import { VOID_ELEMENTS } from './constants.js'

const VOID_ELEMENT_SET = new Set(VOID_ELEMENTS)
const TOKEN_CLOSING = 1
const TOKEN_COMMENT = 2
const TOKEN_DOCTYPE = 4
const TOKEN_IGNORED = 8
const TOKEN_SELF_CLOSING = 16
const TOKEN_INLINE = 64
const TOKEN_NO_INDENT_PREV = TOKEN_DOCTYPE | TOKEN_COMMENT | TOKEN_SELF_CLOSING | TOKEN_CLOSING | TOKEN_INLINE
const TAG_REGEX = /<[A-Za-z]+\b[^>]*(?:.|\n)*?\/?>/ /* Is opening tag or void element. */
const ATTRIBUTE_REGEX = /\s{1}[A-Za-z:@#*?$()\[\].-]+(?:=".*?")?/g /* Matches all tag/element attributes. */
const TAG_NAME_REGEX = /<([A-Za-z_:-]+)/

/**
 * @typedef {object} Token
 * @property {'tag' | 'text'} type
 * @property {string} value
 * @property {number} flags
 * @property {string} [tail]
 */

/**
 * Isolate tags, content, and comments in a single indexOf/charCode scan.
 *
 * @param {string} html The HTML string to evaluate.
 * @param {boolean} strict
 * @param {Map<string,string>} [ignore_map]
 * @returns {Token[]}
 */
const enqueue = (html, strict, ignore_map) => {
  /** @type {Token[]} */
  const lines = []
  const length = html.length
  let pos = 0

  while (pos < length) {
    if (html.charCodeAt(pos) === 60) {
      if (html.startsWith('<!--', pos)) {
        const comment_end = html.indexOf('-->', pos + 4)
        const end = comment_end === -1 ? length - 1 : comment_end + 2
        if (!strict) {
          lines.push({ type: 'tag', value: html.slice(pos, end + 1), flags: TOKEN_COMMENT })
        }
        pos = end + 1
        continue
      }

      const end = html.indexOf('>', pos + 1)
      if (end === -1 || end === pos + 1) {
        pos++
        continue
      }

      const value = html.slice(pos, end + 1)
      const c1 = html.charCodeAt(pos + 1)
      let flags = 0

      if (c1 === 47) {
        flags = TOKEN_CLOSING
      } else if (c1 === 33) {
        if (html.slice(pos, pos + 9).toLowerCase() === '<!doctype') {
          flags = TOKEN_DOCTYPE
        }
      } else if (html.charCodeAt(end - 1) === 47) {
        flags = TOKEN_SELF_CLOSING
      } else {
        let name_end = pos + 1
        while (name_end < end) {
          const code = html.charCodeAt(name_end)
          if (code <= 32 || code === 47) break
          name_end++
        }
        const name_len = name_end - (pos + 1)
        if (name_len >= 2 && name_len <= 6 && VOID_ELEMENT_SET.has(html.slice(pos + 1, name_end).toLowerCase())) {
          flags = TOKEN_SELF_CLOSING
        }
      }

      lines.push({ type: 'tag', value, flags })
      pos = end + 1
    } else {
      const next = html.indexOf('<', pos)
      const end = next === -1 ? length : next

      let has_non_ascii_ws = false
      let has_visible = false
      for (let i = pos; i < end; i++) {
        const code = html.charCodeAt(i)
        if (code > 32) {
          if (code >= 128) has_non_ascii_ws = true
          else {
            has_visible = true
            break
          }
        }
      }

      if (has_visible || (has_non_ascii_ws && html.slice(pos, end).trim().length > 0)) {
        const value = html.slice(pos, end)
        const flags = ignore_map !== undefined && ignore_map.size > 0 && ignore_map.has(value)
          ? TOKEN_IGNORED
          : 0
        lines.push({ type: 'text', value, flags })
      }
      pos = end
    }
  }

  return lines
}

/**
 * Check whether a text string contains at least one character matching /[^><\/\s]/.
 *
 * @param {string} value
 * @returns {boolean}
 */
const hasInlineTextContent = (value) => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code > 32 && code !== 60 && code !== 62 && code !== 47) {
      if (code < 128) return true
      return /[^><\/\s]/.test(value)
    }
  }
  return false
}

/**
 * Collapse simple element pairs into single inline tokens in place while respecting wrap thresholds.
 *
 * @param {Token[]} lines
 * @param {import('htmlfy').Config} config
 * @returns {Token[]}
 */
const collapseInlineTokens = (lines, config) => {
  const { tag_wrap, content_wrap } = config
  const len = lines.length
  let write = 0

  for (let index = 0; index < len; index++) {
    const opening = lines[index]

    if (opening.type === 'tag' && !(opening.flags & (
      TOKEN_CLOSING |
      TOKEN_COMMENT |
      TOKEN_DOCTYPE |
      TOKEN_SELF_CLOSING
    ))) {
      const content = lines[index + 1]
      const is_text = content !== undefined && content.type === 'text'
      const possible_closing = is_text ? lines[index + 2] : content

      if (possible_closing !== undefined && (possible_closing.flags & TOKEN_CLOSING)) {
        const opening_val = opening.value
        const closing_val = possible_closing.value
        const name_len = closing_val.length - 3

        if (name_len > 0 && opening_val.length >= name_len + 2) {
          const after = opening_val.charCodeAt(1 + name_len)
          if (after === 62 || after <= 32) {
            let matched = true
            let valid_empty_name = true

            for (let k = 0; k < name_len; k++) {
              const code = opening_val.charCodeAt(1 + k)
              if (code !== closing_val.charCodeAt(2 + k) || code <= 32 || code === 62) {
                matched = false
                break
              }
              if (valid_empty_name && !(
                (code >= 97 && code <= 122) ||
                (code >= 65 && code <= 90) ||
                (code >= 48 && code <= 57) ||
                code === 95 || code === 58 || code === 46 || code === 45
              )) {
                valid_empty_name = false
              }
            }

            if (matched) {
              const empty_pair = !is_text && valid_empty_name
              const text_pair = is_text &&
                !(content_wrap > 0 && !(content.flags & TOKEN_IGNORED) && content.value.length >= content_wrap) &&
                hasInlineTextContent(content.value)

              if (empty_pair || text_pair) {
                const tail = (text_pair ? content.value.trim() : '') + closing_val

                if (tag_wrap > 0 && opening_val.length > tag_wrap) {
                  lines[write++] = {
                    type: 'tag',
                    value: opening_val,
                    flags: TOKEN_INLINE,
                    tail,
                  }
                } else {
                  lines[write++] = {
                    type: 'tag',
                    value: opening_val + tail,
                    flags: TOKEN_INLINE,
                  }
                }

                index += text_pair ? 2 : 1
                continue
              }
            }
          }
        }
      }
    }

    lines[write++] = opening
  }

  lines.length = write
  return lines
}

/**
 * Process enqueued content.
 *  
 * @param {Token[]} lines
 * @param {import('htmlfy').Config} config
 * @returns {string}
 */
const process = (lines, config) => {
  const step = " ".repeat(config.tab_size)
  const tag_wrap = config.tag_wrap
  const content_wrap = config.content_wrap
  const strict = config.strict

  /* Track current number of indentations needed. */
  let indent_level = 0

  /** @type {string[]} */
  const indent_cache = ['']
  /** @type {string[]} */
  const output_lines = []
  const lines_len = lines.length

  /* Process lines and indent. */
  for (let index = 0; index < lines_len; index++) {
    const source = lines[index]
    let current_line_value = source.value

    let subtrahend = 0
    const prev_line_data = index > 0 ? lines[index - 1] : undefined

    indent_level++

    if (index === 0) subtrahend++
    /* We're processing a closing tag. */
    if (source.flags & TOKEN_CLOSING) subtrahend++
    /* Previous line does not increase indentation (doctype, comment, self-closing, closing, inline, or text). */
    if (
      prev_line_data !== undefined &&
      (prev_line_data.type === 'text' || (prev_line_data.flags & TOKEN_NO_INDENT_PREV))
    ) {
      subtrahend++
    }

    /* Determine offset for line indentation. */
    const current_indent_level = indent_level > subtrahend ? indent_level - subtrahend : 0
    indent_level = current_indent_level

    /**
     * Starts with a single punctuation character.
     * Add punctuation to end of previous line when one exists.
     */
    if (source.type === 'text' && output_lines.length > 0) {
      const c0 = current_line_value.charCodeAt(0)
      if (c0 === 33 || c0 === 44 || c0 === 59 || c0 === 46) {
        const last_index = output_lines.length - 1
        if (current_line_value.length === 1) {
          output_lines[last_index] = output_lines[last_index] + current_line_value
          continue
        } else {
          output_lines[last_index] = output_lines[last_index] + current_line_value.charAt(0)
          current_line_value = current_line_value.slice(1).trim()

          /* If nothing left after extracting punctuation, skip this line. */
          if (current_line_value.length === 0) continue
        }
      }
    }

    if (source.flags & TOKEN_IGNORED) {
      /* Stop processing this line, as it's set to be ignored. */
      output_lines.push(current_line_value)
      continue
    }

    /* Remove comment. */
    if (strict && (source.flags & TOKEN_COMMENT)) continue

    let padding = indent_cache[current_indent_level]
    if (padding === undefined) {
      padding = step.repeat(current_indent_level)
      indent_cache[current_indent_level] = padding
    }

    let result = current_line_value

    /* Under strict mode, strip self-closing slash only on void elements. */
    if (strict && (source.flags & TOKEN_SELF_CLOSING) && result.endsWith('/>')) {
      const tag_name_match = TAG_NAME_REGEX.exec(result)
      if (tag_name_match && VOID_ELEMENT_SET.has(tag_name_match[1].toLowerCase())) {
        const cut = result.length >= 3 && result.charCodeAt(result.length - 3) <= 32
          ? result.length - 3
          : result.length - 2
        result = result.slice(0, cut) + '>'
      }
    }

    if (
      source.type === 'text' && 
      content_wrap > 0 && 
      result.length >= content_wrap
    ) {
      result = wordWrap(result, content_wrap, padding)
    }
    /* Wrap the attributes of open tags and void elements. */
    else if (
      tag_wrap > 0 &&
      (!(source.flags & TOKEN_INLINE) || source.tail !== undefined) &&
      result.length > tag_wrap &&
      TAG_REGEX.test(result)
    ) {
      ATTRIBUTE_REGEX.lastIndex = 0 // Reset stateful regex

      const attributes = []
      let first_attribute_start = -1
      let last_attribute_end = -1
      let attribute_match

      while ((attribute_match = ATTRIBUTE_REGEX.exec(result)) !== null) {
        if (first_attribute_start === -1) first_attribute_start = attribute_match.index
        last_attribute_end = ATTRIBUTE_REGEX.lastIndex
        attributes.push(attribute_match[0].trim())
      }

      if (attributes.length > 0) {
        const opening_part = result.slice(0, first_attribute_start)
        const closing_part = result.slice(last_attribute_end).trim()
        const inner_padding = padding + step
        const wrapped_tag = [padding + opening_part]

        for (let a = 0; a < attributes.length; a++) {
          wrapped_tag.push(inner_padding + attributes[a])
        }

        wrapped_tag.push(padding + closing_part)
        result = wrapped_tag.join('\n')
      } else {
        result = padding + result
      }

      if (source.tail !== undefined) result += source.tail
    } else {
      /* Apply simple indentation (if no wrapping occurred) */
      result = padding + result + (source.tail ?? '')
    }

    /* Add the processed line (or lines if wordWrap creates them) to the output */
    output_lines.push(result)
  }

  /* Join all processed lines into the final HTML string */
  let final_html = output_lines.join("\n")

  /* Trim leading and/or trailing line returns. */
  if (final_html.startsWith("\n")) final_html = final_html.substring(1)
  if (final_html.endsWith("\n")) final_html = final_html.substring(0, final_html.length - 1)

  return final_html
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

  /** @type {Map<any,any> | undefined} */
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
  let lines = enqueue(html, validated_config.strict, ignore_map)
  lines = collapseInlineTokens(lines, validated_config)
  html = process(lines, validated_config)

  /* Revert html text within attribute values. */
  if (has_ignored_attributes) html = unsetIgnoreAttribute(html, constants)

  /* Re-insert ignored elements. */
  if (ignore_map) {
    html = reinsertIgnoredBlocks(html, ignore_map)
  }

  return html
}
