import { stripVTControlCharacters } from 'node:util'

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })
const ascii = /^[\x20-\x7e]*$/
export const clean = (value) =>
  stripVTControlCharacters(String(value)).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')

// Terminals count cells, not UTF-16 code units. Keep grapheme clusters intact
// and treat East Asian wide characters and emoji presentation as two cells.
function cells(cluster) {
  if (/^[\p{Mark}\p{Format}]+$/u.test(cluster)) return 0
  if (/[\p{Emoji_Presentation}\ufe0f\u20e3]/u.test(cluster)) return 2
  const c = cluster.codePointAt(0)
  return c >= 0x1100 &&
    (c <= 0x115f ||
      c === 0x2329 ||
      c === 0x232a ||
      (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) ||
      (c >= 0xa960 && c <= 0xa97c) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe10 && c <= 0xfe19) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff01 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      (c >= 0x16fe0 && c <= 0x18dff) ||
      (c >= 0x1aff0 && c <= 0x1b2ff) ||
      (c >= 0x1f200 && c <= 0x1f251) ||
      (c >= 0x20000 && c <= 0x3fffd))
    ? 2
    : 1
}

export function fit(value, width, pad = false) {
  const text = clean(value)
  if (ascii.test(text)) return pad ? text.slice(0, width).padEnd(width) : text.slice(0, width)
  let used = 0,
    end = 0
  for (const { segment } of graphemes.segment(text)) {
    const size = cells(segment)
    if (used + size > width) break
    used += size
    end += segment.length
  }
  return text.slice(0, end) + (pad ? ' '.repeat(width - used) : '')
}

export function wrap(value, width) {
  if (!Number.isSafeInteger(width) || width < 1) return []
  const lines = []
  for (const line of String(value).split('\n')) {
    const text = clean(line)
    if (ascii.test(text)) {
      for (let i = 0; i < Math.max(text.length, 1); i += width) lines.push(text.slice(i, i + width))
      continue
    }
    let row = '',
      used = 0
    for (const { segment } of graphemes.segment(text)) {
      const size = cells(segment)
      if (used && used + size > width) {
        lines.push(row)
        row = ''
        used = 0
      }
      row += segment
      used += size
    }
    lines.push(row)
  }
  return lines
}

export function writeLine(...words) {
  process.stdout.write(words.join(' ') + '\n')
}
