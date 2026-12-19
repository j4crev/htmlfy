import { CONFIG, VOID_ELEMENTS } from './constants.js'

/**
 * @typedef {object} HtmlfyConstants
 * @property {string} CONTENT_IGNORE_PLACEHOLDER
 * @property {string} SELF_CLOSING_PLACEHOLDER
 * @property {string} ATTRIBUTE_IGNORE_PLACEHOLDER
 */

/**
 * Create the placeholders used during one formatting operation.
 *
 * @param {string} [ignore_with]
 * @returns {HtmlfyConstants}
 */
export const createConstants = (ignore_with = CONFIG.ignore_with) => ({
  CONTENT_IGNORE_PLACEHOLDER: `${ignore_with}_`,
  SELF_CLOSING_PLACEHOLDER: `${ignore_with}/_>`,
  ATTRIBUTE_IGNORE_PLACEHOLDER: `${ignore_with}=_`
})

const DEFAULT_CONSTANTS = createConstants()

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
export const isAsciiLetter = (code) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122)

/**
 * Check whether str.slice(start, start + len) matches an HTML void element name (case-insensitive ASCII)
 * without allocating substrings.
 *
 * @param {string} str
 * @param {number} start
 * @param {number} len
 * @returns {boolean}
 */
export const isVoidTagAt = (str, start, len) => {
  const c0 = str.charCodeAt(start) | 32
  switch (len) {
    case 2: {
      const c1 = str.charCodeAt(start + 1) | 32
      return (c0 === 98 && c1 === 114) || (c0 === 104 && c1 === 114)
    }
    case 3: {
      const c1 = str.charCodeAt(start + 1) | 32
      const c2 = str.charCodeAt(start + 2) | 32
      return (c0 === 99 && c1 === 111 && c2 === 108) ||
        (c0 === 105 && c1 === 109 && c2 === 103) ||
        (c0 === 119 && c1 === 98 && c2 === 114)
    }
    case 4: {
      const c1 = str.charCodeAt(start + 1) | 32
      const c2 = str.charCodeAt(start + 2) | 32
      const c3 = str.charCodeAt(start + 3) | 32
      return (c0 === 97 && c1 === 114 && c2 === 101 && c3 === 97) ||
        (c0 === 98 && c1 === 97 && c2 === 115 && c3 === 101) ||
        (c0 === 108 && c1 === 105 && c2 === 110 && c3 === 107) ||
        (c0 === 109 && c1 === 101 && c2 === 116 && c3 === 97)
    }
    case 5: {
      const c1 = str.charCodeAt(start + 1) | 32
      const c2 = str.charCodeAt(start + 2) | 32
      const c3 = str.charCodeAt(start + 3) | 32
      const c4 = str.charCodeAt(start + 4) | 32
      return (c0 === 101 && c1 === 109 && c2 === 98 && c3 === 101 && c4 === 100) ||
        (c0 === 105 && c1 === 110 && c2 === 112 && c3 === 117 && c4 === 116) ||
        (c0 === 112 && c1 === 97 && c2 === 114 && c3 === 97 && c4 === 109) ||
        (c0 === 116 && c1 === 114 && c2 === 97 && c3 === 99 && c4 === 107)
    }
    case 6:
      return c0 === 115 &&
        (str.charCodeAt(start + 1) | 32) === 111 &&
        (str.charCodeAt(start + 2) | 32) === 117 &&
        (str.charCodeAt(start + 3) | 32) === 114 &&
        (str.charCodeAt(start + 4) | 32) === 99 &&
        (str.charCodeAt(start + 5) | 32) === 101
    default:
      return false
  }
}

/**
 * Case-insensitive ASCII comparison of str at `start` against a lowercase ASCII literal
 * without allocating substrings.
 *
 * @param {string} str
 * @param {number} start
 * @param {string} lower
 * @returns {boolean}
 */
export const eqLowerAt = (str, start, lower) => {
  const len = lower.length
  if (start + len > str.length) return false
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(start + i)
    const lc = lower.charCodeAt(i)
    if (c !== lc && (c < 65 || c > 90 || c + 32 !== lc)) return false
  }
  return true
}

/**
 * @param {number} code
 * @returns {boolean}
 */
const isTagNameChar = (code) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 58 || code === 46 || code === 95 || code === 45

const REGEX_SPECIAL_CHARS = /[.*+?^${}()|[\]\\]/g

/**
 * Escape regular expression metacharacters in a literal string.
 *
 * @param {string} value
 * @returns {string}
 */
const escapeRegExp = (value) => value.replace(REGEX_SPECIAL_CHARS, '\\$&')

const STANDARD_ELEMENT_REGEX = /^[A-Za-z][A-Za-z0-9]*$/
const NAMESPACED_ELEMENT_REGEX = /^(?:[A-Za-z][A-Za-z0-9]*:)[A-Za-z][A-Za-z0-9]*$/
const CUSTOM_ELEMENT_REGEX = /^(?:[a-z][a-z0-9._]*:)?[a-z][a-z0-9._]*-[a-z0-9._-]+$/

/**
 * Visit complete tags without treating brackets inside quoted attributes as boundaries.
 * Returning true from the visitor stops the scan.
 *
 * @param {string} content
 * @param {(tag: string, start: number, end: number) => boolean | void} visitor
 * @returns {boolean}
 */
const scanTags = (content, visitor) => {
  const len = content.length
  let tag_start = -1
  let quote = 0

  for (let index = 0; index < len; index++) {
    if (tag_start === -1) {
      const next = content.indexOf('<', index)
      if (next === -1) return false
      if (content.startsWith('<!--', next)) {
        const comment_end = content.indexOf('-->', next + 4)
        if (comment_end === -1) return false
        index = comment_end + 2
        continue
      }
      tag_start = next
      index = next
      continue
    }

    const code = content.charCodeAt(index)

    if (quote !== 0) {
      if (code === quote) quote = 0
      continue
    }

    if (code === 34 || code === 39) {
      quote = code
    } else if (code === 60) {
      tag_start = index
    } else if (code === 62) {
      if (visitor(content.slice(tag_start, index + 1), tag_start, index + 1)) return true
      tag_start = -1
    }
  }

  return false
}

/**
 * Parse the name of an opening tag and return its end offset within the tag.
 * Per HTML5 tag open state, the tag name must immediately follow '<'.
 *
 * @param {string} tag
 * @returns {{ name: string, name_end: number } | undefined}
 */
const getOpeningTag = (tag) => {
  const len = tag.length
  if (len < 3 || !isAsciiLetter(tag.charCodeAt(1))) return

  let name_end = 2
  while (name_end < len) {
    const code = tag.charCodeAt(name_end)
    if (code === 47 || code === 62 || isWhitespaceAt(tag, name_end)) break
    if (!isTagNameChar(code)) return
    name_end++
  }

  return { name: tag.slice(1, name_end), name_end }
}

/**
 * Transform complete opening tags while preserving all content between them.
 *
 * @param {string} content
 * @param {(tag: string, name: string, name_end: number) => string} transform
 * @returns {string}
 */
export const transformOpeningTags = (content, transform) => {
  const chunks = []
  let previous_end = 0

  scanTags(content, (tag, start, end) => {
    const opening_tag = getOpeningTag(tag)
    if (!opening_tag) return

    chunks.push(
      content.slice(previous_end, start),
      transform(tag, opening_tag.name, opening_tag.name_end)
    )
    previous_end = end
  })

  if (chunks.length === 0) return content
  chunks.push(content.slice(previous_end))
  return chunks.join('')
}

/**
 * Checks if content contains at least one HTML element or custom HTML element.
 * 
 * The first regex matches void and self-closing elements.
 * The second regex matches normal HTML elements, plus they can have a namespace.
 * The third regex matches custom HTML elemtns, plus they can have a namespace.
 * 
 * HTML elements should begin with a letter, and can end with a letter or number.
 * 
 * Custom elements must begin with a letter, and can end with a letter, number,
 * hyphen, underscore, or period. However, all letters must be lowercase.
 * They must have at least one hyphen, and can only have periods and underscores if there is a hyphen.
 * 
 * These regexes are based on
 * https://w3c.github.io/html-reference/syntax.html#tag-name
 * and
 * https://html.spec.whatwg.org/multipage/custom-elements.html#valid-custom-element-name
 * respectively.
 * 
 * @param {string} content Content to evaluate.
 * @returns {boolean} A boolean.
 */
export const isHtml = (content) => {
  /** @type {Set<string> | null} */
  let paired_elements = null

  return scanTags(content, (tag) => {
    if (tag.charCodeAt(1) === 47) {
      if (paired_elements === null) return false
      return paired_elements.has(tag.slice(2, -1))
    }

    const opening_tag = getOpeningTag(tag)
    if (!opening_tag) return false

    const suffix_code = tag.charCodeAt(opening_tag.name_end)
    if (!(
      suffix_code === 62 ||
      isWhitespaceAt(tag, opening_tag.name_end) ||
      (suffix_code === 47 && tag.charCodeAt(opening_tag.name_end + 1) === 62)
    )) {
      return false
    }

    if (STANDARD_ELEMENT_REGEX.test(opening_tag.name)) return true
    if (NAMESPACED_ELEMENT_REGEX.test(opening_tag.name) || CUSTOM_ELEMENT_REGEX.test(opening_tag.name)) {
      if (paired_elements === null) paired_elements = new Set()
      paired_elements.add(opening_tag.name)
    }

    return false
  })
}

/**
 * Generic utility which merges two objects.
 * 
 * @param {any} current Original object.
 * @param {any} updates Object to merge with original.
 * @returns {any}
 */
const mergeObjects = (current, updates) => {
  if (!current || !updates)
    throw new Error("Both 'current' and 'updates' must be passed-in to mergeObjects()")

  /**
   * @type {any}
   */
  let merged
  
  if (Array.isArray(current)) {
    merged = current.length === 0 ? [...updates] : structuredClone(current).concat(updates)
  } else if (typeof current === 'object') {
    merged = { ...current }
    for (let key of Object.keys(updates)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
      const next = updates[key]
      if (next === null || typeof next !== 'object') {
        merged[key] = next
      } else {
        /* key is an object, run mergeObjects again. */
        merged[key] = mergeObjects(merged[key] || {}, next)
      }
    }
  }

  return merged
}

/**
 * Merge a user config with the default config.
 * 
 * @param {import('htmlfy').Config} default_config The default config.
 * @param {import('htmlfy').UserConfig} config The user config.
 * @returns {import('htmlfy').Config}
 */
export const mergeConfig = (default_config, config) => {
  return mergeObjects(default_config, config)
}

/**
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 */
export const protectAttributes = (html, constants = DEFAULT_CONSTANTS) => {
  return transformOpeningTags(html, (tag, _name, name_end) => {
    const attrs = tag.slice(name_end)
    if (!/\s/.test(attrs)) return tag
    return tag.slice(0, name_end) + attrs
      .replace(/\n/g, constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'nl!')
      .replace(/\r/g, constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'cr!')
      .replace(/\s/g, constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'ws!')
  })
}

/**
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 */
export const protectContent = (html, constants = DEFAULT_CONSTANTS) => {
  return html
    .replace(/\n/g, constants.CONTENT_IGNORE_PLACEHOLDER + 'nl!')
    .replace(/\r/g, constants.CONTENT_IGNORE_PLACEHOLDER + 'cr!')
    .replace(/\s/g, constants.CONTENT_IGNORE_PLACEHOLDER + 'ws!')
}

/**
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 */
export const finalProtectContent = (html, constants = DEFAULT_CONSTANTS) => {
  const escaped_placeholder = escapeRegExp(constants.CONTENT_IGNORE_PLACEHOLDER)
  const regex = new RegExp(
    `\\s*<([a-zA-Z0-9:-]+)[^>]*>\\n\\s*<\\/\\1>(?=\\n[ ]*[^\\n]*${escaped_placeholder}[^\\n]*\\n)(\\n[ ]*\\S[^\\n]*\\n)|<([a-zA-Z0-9:-]+)[^>]*>(?=\\n[ ]*[^\\n]*${escaped_placeholder}[^\\n]*\\n)(\\n[ ]*\\S[^\\n]*\\n\\s*)<\\/\\3>`,
    'g'
  )

  return html.replace(regex, (/** @type {string} */match, p1, p2, p3, p4) => {
    const text_to_protect = p2 || p4
    if (!text_to_protect) return match

    const protected_text = protectContent(text_to_protect, constants)
    const offset = match.lastIndexOf(text_to_protect)
    return match.slice(0, offset) + protected_text + match.slice(offset + text_to_protect.length)
  })
}

/**
 * Replace html brackets with ignore string.
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 * @returns {string}
 */
export const setIgnoreAttribute = (html, constants = DEFAULT_CONSTANTS) => {
  // Most documents do not contain HTML-like brackets inside attribute values.
  if (!/=\s*(?:"[^"]*[<>][^"]*"|'[^']*[<>][^']*')/.test(html)) return html

  return transformOpeningTags(html, (tag, name, name_end) => {
    let quote = ''
    let previous_end = 0
    const chunks = []

    for (let index = name_end; index < tag.length - 1; index++) {
      const character = tag[index]

      if (!quote && (character === '"' || character === "'")) {
        quote = character
      } else if (quote && character === quote) {
        quote = ''
      } else if (quote && (character === '<' || character === '>')) {
        chunks.push(
          tag.slice(previous_end, index),
          constants.ATTRIBUTE_IGNORE_PLACEHOLDER + (character === '<' ? 'lt!' : 'gt!')
        )
        previous_end = index + 1
      }
    }

    if (chunks.length === 0) return tag
    chunks.push(tag.slice(previous_end))
    return chunks.join('')
  })
}

/**
 * Trim leading and trailing whitespace characters.
 * 
 * @param {string} html
 * @param {string[]} trim
 * @returns {string}
 */
export const trimify = (html, trim) => {
  if (trim.length === 0) return html
  const escaped = trim.length === 1
    ? escapeRegExp(trim[0])
    : trim.map(escapeRegExp).join('|')
  const leading_whitespace = new RegExp(`(<(?:${escaped})(?:\\s[^>]*)?>)\\s+`, 'g')
  const trailing_whitespace = new RegExp(`\\s+(</(?:${escaped})>)`, 'g')

  return html
    .replace(leading_whitespace, '$1')
    .replace(trailing_whitespace, '$1')
}

/**
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 */
export const unprotectAttributes = (html, constants = DEFAULT_CONSTANTS) => {
  if (!html.includes(constants.ATTRIBUTE_IGNORE_PLACEHOLDER)) return html

  const nl = constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'nl!'
  const cr = constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'cr!'
  const ws = constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'ws!'
  const chunks = []
  let previous_end = 0

  scanTags(html, (tag, start, end) => {
    if (tag.length < 3 || !isAsciiLetter(tag.charCodeAt(1))) return
    if (!tag.includes(constants.ATTRIBUTE_IGNORE_PLACEHOLDER)) return

    chunks.push(
      html.slice(previous_end, start),
      tag.replaceAll(nl, '\n').replaceAll(cr, '\r').replaceAll(ws, ' ')
    )
    previous_end = end
  })

  if (chunks.length === 0) return html
  chunks.push(html.slice(previous_end))
  return chunks.join('')
}

/**
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 */
export const unprotectContent = (html, constants = DEFAULT_CONSTANTS) => {
  if (!html.includes(constants.CONTENT_IGNORE_PLACEHOLDER)) return html

  return html
    .replaceAll(constants.CONTENT_IGNORE_PLACEHOLDER + 'nl!', '\n')
    .replaceAll(constants.CONTENT_IGNORE_PLACEHOLDER + 'cr!', '\r')
    .replaceAll(constants.CONTENT_IGNORE_PLACEHOLDER + 'ws!', ' ')
}

/**
 * Replace ignore string with html brackets.
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 * @returns {string}
 */
export const unsetIgnoreAttribute = (html, constants = DEFAULT_CONSTANTS) => {
  if (!html.includes(constants.ATTRIBUTE_IGNORE_PLACEHOLDER)) return html

  const lt_placeholder = constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'lt!'
  const gt_placeholder = constants.ATTRIBUTE_IGNORE_PLACEHOLDER + 'gt!'

  return transformOpeningTags(html, (tag, _name, name_end) => {
    const attrs = tag.slice(name_end)
    if (!attrs.includes(constants.ATTRIBUTE_IGNORE_PLACEHOLDER)) return tag
    return tag.slice(0, name_end) + attrs.replaceAll(lt_placeholder, '<').replaceAll(gt_placeholder, '>')
  })
}

/**
 * Validate any passed-in config options and merge with CONFIG.
 * 
 * @param {import('htmlfy').UserConfig} config A user config.
 * @returns {import('htmlfy').Config} A validated config.
 */
export const validateConfig = (config) => {
  if (config === null || typeof config !== 'object' || Array.isArray(config))
    throw new Error('Config must be an object.')

  /** @type {import('htmlfy').Config} */
  const validated = {
    content_wrap: CONFIG.content_wrap,
    ignore: [...CONFIG.ignore],
    ignore_with: CONFIG.ignore_with,
    strict: CONFIG.strict,
    tab_size: CONFIG.tab_size,
    tag_wrap: CONFIG.tag_wrap,
    trim: [...CONFIG.trim],
  }

  if (Object.hasOwn(config, 'tab_size') && config.tab_size !== undefined) {
    let tab_size = config.tab_size
    if (typeof tab_size !== 'number')
      throw new Error(`tab_size must be a number, not ${typeof config.tab_size}.`)

    const safe = Number.isSafeInteger(tab_size)
    if (!safe)
      throw new Error(`Tab size ${tab_size} is not safe. See https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/isSafeInteger for more info.`)

    tab_size = Math.floor(tab_size)
    if (tab_size < 1 || tab_size > 16)
      throw new Error('Tab size out of range. Expecting 1 to 16.')

    validated.tab_size = tab_size
  }

  if (Object.hasOwn(config, 'content_wrap') && config.content_wrap !== undefined) {
    if (typeof config.content_wrap !== 'number')
      throw new Error(`content_wrap config must be a number, not ${typeof config.content_wrap}.`)
    if (!Number.isFinite(config.content_wrap) || config.content_wrap < 0)
      throw new Error('content_wrap must be a non-negative finite number.')
    validated.content_wrap = config.content_wrap
  }

  if (Object.hasOwn(config, 'ignore') && config.ignore !== undefined) {
    if (!Array.isArray(config.ignore) || !config.ignore.every((e) => typeof e === 'string'))
      throw new Error('Ignore config must be an array of strings.')
    validated.ignore = [...config.ignore]
  }

  if (Object.hasOwn(config, 'ignore_with') && config.ignore_with !== undefined) {
    if (typeof config.ignore_with !== 'string')
      throw new Error(`ignore_with must be a string, not ${typeof config.ignore_with}.`)
    if (config.ignore_with.startsWith('_'))
      throw new Error(`ignore_with cannot start with an underscore.`)
    validated.ignore_with = config.ignore_with
  }

  if (Object.hasOwn(config, 'strict') && config.strict !== undefined) {
    if (typeof config.strict !== 'boolean')
      throw new Error(`Strict config must be a boolean, not ${typeof config.strict}.`)
    validated.strict = config.strict
  }

  if (Object.hasOwn(config, 'tag_wrap') && config.tag_wrap !== undefined) {
    if (typeof config.tag_wrap !== 'number')
      throw new Error(`tag_wrap config must be a number, not ${typeof config.tag_wrap}.`)
    if (!Number.isFinite(config.tag_wrap) || config.tag_wrap < 0)
      throw new Error('tag_wrap must be a non-negative finite number.')
    validated.tag_wrap = config.tag_wrap
  }

  if (Object.hasOwn(config, 'trim') && config.trim !== undefined) {
    if (!Array.isArray(config.trim) || !config.trim.every((e) => typeof e === 'string'))
      throw new Error('Trim config must be an array of strings.')
    validated.trim = [...config.trim]
  }

  return validated
}

/**
 * 
 * @param {string} text 
 * @param {number} width 
 * @param {string} indent
 * @param {HtmlfyConstants} [constants]
 */
export const wordWrap = (text, width, indent, constants) => {
  const words = text.trim().split(/\s+/)
  
  if (words.length === 0 || (words.length === 1 && words[0] === ''))
    return ""

  /** @type {string[]} */
  const lines = []
  /** @type {string[]} */
  const current_words = []
  let current_length = 0

  const flushLine = () => {
    if (current_words.length === 0) return
    lines.push(indent + current_words.join(' '))
    current_words.length = 0
    current_length = 0
  }

  for (const word of words) {
    if (word === "") continue

    if (word.length >= width) {
      flushLine()
      lines.push(indent + word)
      continue
    }

    const next_length = current_length + (current_words.length === 0 ? 0 : 1) + word.length
    if (next_length <= width) {
      current_words.push(word)
      current_length = next_length
    } else {
      flushLine()
      current_words.push(word)
      current_length = word.length
    }
  }

  flushLine()

  const result = lines.join("\n")

  return constants ? protectContent(result, constants) : result
}

const IGNORE_MARKER_PREFIX = "___HTMLFY_SPECIAL_IGNORE_MARKER_"
const IGNORE_MARKER_REGEX = /___HTMLFY_SPECIAL_IGNORE_MARKER_(?:[a-z0-9]+_)?\d+___/g
const TEXTAREA_MARKER_PREFIX = "___HTMLFY_TEXTAREA_MARKER_"
const TEXTAREA_MARKER_REGEX = /___HTMLFY_TEXTAREA_MARKER_(?:[a-z0-9]+_)?\d+___/g
const NONCE_WORDS = new Uint32Array(2)

/**
 * Generate a per-call marker prefix guaranteed not to appear in the input HTML.
 *
 * @param {string} html
 * @param {string} base_prefix
 * @returns {string}
 */
const createUniqueMarkerPrefix = (html, base_prefix) => {
  while (true) {
    let nonce
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(NONCE_WORDS)
      nonce = NONCE_WORDS[0].toString(36) + NONCE_WORDS[1].toString(36)
    } else {
      nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    }
    const prefix = `${base_prefix}${nonce}_`
    if (!html.includes(prefix)) return prefix
  }
}

/**
 * Parse the end offset of an opening tag name directly within `content`.
 * Returns -1 if the range does not start with a valid opening tag.
 *
 * @param {string} content
 * @param {number} start
 * @param {number} end
 * @returns {number}
 */
export const getOpeningTagNameEnd = (content, start, end) => {
  if (end - start < 3 || !isAsciiLetter(content.charCodeAt(start + 1))) return -1

  let name_end = start + 2
  while (name_end < end) {
    const code = content.charCodeAt(name_end)
    if (code === 47 || code === 62 || isWhitespaceAt(content, name_end)) break
    if (!isTagNameChar(code)) return -1
    name_end++
  }

  return name_end
}

/**
 * Transform complete opening tags by range, skipping closing tags and avoiding
 * substring allocations for unmodified tags.
 *
 * @param {string} content
 * @param {(content: string, start: number, end: number, name_end: number) => string | undefined} transform
 * @returns {string}
 */
export const transformOpeningTagRanges = (content, transform) => {
  const len = content.length
  /** @type {string[] | null} */
  let chunks = null
  let previous_end = 0
  let tag_start = -1
  let quote = 0

  for (let index = 0; index < len; index++) {
    if (tag_start === -1) {
      const next = content.indexOf('<', index)
      if (next === -1) break
      const c1 = content.charCodeAt(next + 1)
      if (c1 === 33 && content.startsWith('<!--', next)) {
        const comment_end = content.indexOf('-->', next + 4)
        if (comment_end === -1) break
        index = comment_end + 2
        continue
      }
      if (c1 === 47) {
        let ci = next + 2
        while (ci < len) {
          const cc = content.charCodeAt(ci)
          if (cc === 62) { index = ci; break }
          if (cc === 60) { index = ci - 1; break }
          ci++
        }
        if (ci >= len) break
        continue
      }
      tag_start = next
      index = next
      continue
    }

    const code = content.charCodeAt(index)

    if (quote !== 0) {
      if (code === quote) quote = 0
      continue
    }

    if (code === 34 || code === 39) {
      quote = code
    } else if (code === 60) {
      tag_start = index
    } else if (code === 62) {
      const end = index + 1
      const name_end = getOpeningTagNameEnd(content, tag_start, end)
      if (name_end !== -1) {
        const replacement = transform(content, tag_start, end, name_end)
        if (replacement !== undefined) {
          if (chunks === null) chunks = []
          chunks.push(content.slice(previous_end, tag_start), replacement)
          previous_end = end
        }
      }
      tag_start = -1
    }
  }

  if (chunks === null) return content
  chunks.push(content.slice(previous_end))
  return chunks.join('')
}

/**
 * Extract the contents of matching elements in one traversal.
 *
 * @param {string} html
 * @param {Set<string> | null} names
 * @param {string | null} single_name
 * @param {string} marker_prefix
 * @param {(content: string) => string} [transform]
 * @returns {{ html_with_markers: string, extracted_map: Map<string,string> }}
 */
const extractBlocks = (html, names, single_name, marker_prefix, transform = content => content) => {
  const extracted_blocks = new Map()
  /** @type {string[] | null} */
  let chunks = null
  let unique_prefix = ''
  let marker_id = 0
  let previous_end = 0
  const len = html.length
  const single_len = single_name !== null ? single_name.length : 0

  /** @type {string | undefined} */
  let active_name
  let active_name_len = 0
  let active_content_start = -1
  let tag_start = -1
  let quote = 0

  for (let index = 0; index < len; index++) {
    if (active_name !== undefined) {
      const next_lt = html.indexOf('<', index)
      if (next_lt === -1) break
      index = next_lt

      let closing_index = index + 1
      while (closing_index < len && isWhitespaceAt(html, closing_index)) closing_index++
      if (html.charCodeAt(closing_index) !== 47) continue

      closing_index++
      while (closing_index < len && isWhitespaceAt(html, closing_index)) closing_index++
      if (!eqLowerAt(html, closing_index, active_name)) continue

      closing_index += active_name_len
      while (closing_index < len && isWhitespaceAt(html, closing_index)) closing_index++
      if (html.charCodeAt(closing_index) !== 62) continue

      if (!unique_prefix) unique_prefix = createUniqueMarkerPrefix(html, marker_prefix)
      const marker = `${unique_prefix}${marker_id++}___`
      if (chunks === null) chunks = []
      chunks.push(html.slice(previous_end, active_content_start), marker)
      extracted_blocks.set(marker, transform(html.slice(active_content_start, index)))
      previous_end = index
      active_name = undefined
      active_content_start = -1
      index = closing_index
      continue
    }

    if (tag_start === -1) {
      const next_lt = html.indexOf('<', index)
      if (next_lt === -1) break
      const c1 = html.charCodeAt(next_lt + 1)
      if (c1 === 33 && html.startsWith('<!--', next_lt)) {
        const comment_end = html.indexOf('-->', next_lt + 4)
        if (comment_end === -1) break
        index = comment_end + 2
        continue
      }
      if (c1 === 47) {
        let ci = next_lt + 2
        while (ci < len) {
          const cc = html.charCodeAt(ci)
          if (cc === 62) { index = ci; break }
          if (cc === 60) { index = ci - 1; break }
          ci++
        }
        if (ci >= len) break
        continue
      }
      tag_start = next_lt
      index = next_lt
      continue
    }

    const code = html.charCodeAt(index)

    if (quote !== 0) {
      if (code === quote) quote = 0
      continue
    }

    if (code === 34 || code === 39) {
      quote = code
    } else if (code === 60) {
      tag_start = index
    } else if (code === 62) {
      if (html.charCodeAt(index - 1) !== 47) {
        const name_end = getOpeningTagNameEnd(html, tag_start, index + 1)
        if (name_end !== -1) {
          const name_start = tag_start + 1
          const name_len = name_end - name_start
          if (single_name !== null) {
            if (name_len === single_len && eqLowerAt(html, name_start, single_name)) {
              active_name = single_name
              active_name_len = single_len
              active_content_start = index + 1
            }
          } else if (names !== null) {
            const lower_name = html.slice(name_start, name_end).toLowerCase()
            if (names.has(lower_name)) {
              active_name = lower_name
              active_name_len = lower_name.length
              active_content_start = index + 1
            }
          }
        }
      }
      tag_start = -1
    }
  }

  if (chunks === null)
    return { html_with_markers: html, extracted_map: extracted_blocks }

  chunks.push(html.slice(previous_end))
  return { html_with_markers: chunks.join(''), extracted_map: extracted_blocks }
}

/**
 * Extract any HTML blocks to be ignored,
 * and replace them with a placeholder for re-insertion later.
 *
 * @param {string} html
 * @param {string[]} ignore
 * @returns {{ html_with_markers: string, extracted_map: Map<string,string> }}
 */
export function extractIgnoredBlocks(html, ignore) {
  if (ignore.length === 1) {
    return extractBlocks(html, null, ignore[0].toLowerCase(), IGNORE_MARKER_PREFIX)
  }
  return extractBlocks(html, new Set(ignore.map(name => name.toLowerCase())), null, IGNORE_MARKER_PREFIX)
}

/**
 * Protect textarea contents without expanding them into entities.
 *
 * @param {string} html
 * @returns {{ html_with_markers: string, extracted_map: Map<string,string> }}
 */
export function extractTextareaBlocks(html) {
  return extractBlocks(html, null, 'textarea', TEXTAREA_MARKER_PREFIX, content => content.replace(/\s+/g, ' '))
}

/**
 * Re-insert ignored HTML blocks.
 * 
 * @param {string} html_with_markers 
 * @param {Map<any,any>} extracted_map 
 * @returns 
 */
export function reinsertIgnoredBlocks(html_with_markers, extracted_map) {
  if (extracted_map.size === 0) return html_with_markers
  return html_with_markers.replace(IGNORE_MARKER_REGEX, marker => extracted_map.get(marker) ?? marker)
}

/**
 * Re-insert protected textarea contents in one pass.
 *
 * @param {string} html_with_markers
 * @param {Map<string,string>} extracted_map
 * @returns {string}
 */
export function reinsertTextareaBlocks(html_with_markers, extracted_map) {
  if (extracted_map.size === 0) return html_with_markers
  return html_with_markers.replace(TEXTAREA_MARKER_REGEX, marker => extracted_map.get(marker) ?? marker)
}

const VOID_ELEMENT_SET = new Set(VOID_ELEMENTS)

/**
 * Add a placeholder for void elements that are not self-closing.
 * This is for internal processing only.
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 * @returns {string}
 */
export function setSelfClosing(html, constants = DEFAULT_CONSTANTS) {
  return transformOpeningTags(html, (tag, name) => {
    if (!VOID_ELEMENT_SET.has(name.toLowerCase()) || tag.endsWith('/>')) return tag
    return `${tag.slice(0, -1)}${constants.SELF_CLOSING_PLACEHOLDER}`
  })
}

/**
 * Remove internal placeholder for non-native self-closing void elements.
 * 
 * @param {string} html
 * @param {HtmlfyConstants} [constants]
 * @returns {string}
 */
export function unsetSelfClosing(html, constants = DEFAULT_CONSTANTS) {
  return html.replaceAll(constants.SELF_CLOSING_PLACEHOLDER, ">")
}
