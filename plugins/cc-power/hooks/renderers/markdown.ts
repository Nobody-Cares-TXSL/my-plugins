// Finds the tables and fenced code in a reply so they can be drawn as cards; the rest
// stays markdown.

type Align = 'left' | 'right' | 'center'

export type Table = { kind: 'table'; header: string[]; align: Align[]; rows: string[][]; raw?: string }

// `raw` is the fence as written, for the surfaces that keep Claude Code's own drawing.
export type Code = { kind: 'code'; lang: string; code: string; raw: string }

// `tex` is the formula alone; `raw` the block as written, kept for the copy button.
export type Math = { kind: 'math'; tex: string; raw: string }

export type Segment = { kind: 'text'; text: string } | Table | Code | Math

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const FENCE = /^\s*(`{3,}|~{3,})\s*(.*)$/

function closesFence(line: string, marker: string): boolean {
  const closing = line.trim()
  return closing.length >= marker.length && closing === marker[0]?.repeat(closing.length)
}

export function mapOutsideFences(text: string, renderLine: (line: string) => string): string {
  let marker = ''
  return text.split('\n').map(line => {
    if (marker) {
      if (closesFence(line, marker)) marker = ''
      return line
    }
    marker = FENCE.exec(line)?.[1] ?? ''
    return marker ? line : renderLine(line)
  }).join('\n')
}

// Inline emphasis and code ticks read as noise in a padded cell.
const clean = (cell: string): string =>
  cell.replace(/\*\*|__|`/g, '').replace(/\\\|/g, '|').trim()

function cellsOf(line: string, renderCell?: (cell: string) => string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '')

  return inner.split(/(?<!\\)\|/).map(cell => clean(renderCell ? renderCell(cell.trim()) : cell))
}

const alignOf = (cell: string): Align => {
  const spec = cell.trim()

  if (spec.startsWith(':') && spec.endsWith(':')) {
    return 'center'
  }

  return spec.endsWith(':') ? 'right' : 'left'
}

const fit = (cells: string[], width: number): string[] =>
  cells.length === width ? cells : Array.from({ length: width }, (_, i) => cells[i] ?? '')

// Optionally split display formulas out as their own segments.
export function splitReply(markdown: string, {
  math = false, renderCell, tableRows = true,
}: { math?: boolean; renderCell?: (cell: string) => string; tableRows?: boolean } = {}): Segment[] {
  const lines = markdown.split('\n')
  const segments: Segment[] = []
  let text: string[] = []

  const flush = () => {
    const joined = text.join('\n')
    if (joined.trim()) segments.push({ kind: 'text', text: joined })
    text = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const next = lines[i + 1] ?? ''

    const fence = FENCE.exec(line)

    if (math && fence === null) {
      const formula = displayMath(lines, i)

      if (formula !== null) {
        flush()
        segments.push({ kind: 'math', tex: formula.tex, raw: lines.slice(i, formula.end + 1).join('\n') })
        i = formula.end
        continue
      }
    }

    // A closed fence becomes a code segment; one still streaming stays text.
    if (fence?.[1]) {
      let close = i + 1
      while (close < lines.length && !closesFence(lines[close] ?? '', fence[1])) close++

      if (close === lines.length) {
        text.push(lines.slice(i).join('\n'))
        break
      }

      const lang = /^[\w+#.-]*/.exec(fence[2] ?? '')?.[0]?.toLowerCase() ?? ''
      const code = lines.slice(i + 1, close).join('\n')
      const raw = lines.slice(i, close + 1).join('\n')
      if (math && lang === 'math') {
        flush()
        segments.push({ kind: 'math', tex: code, raw })
      } else {
        flush()
        segments.push({ kind: 'code', lang, code, raw })
      }
      i = close
      continue
    }

    const header = line.includes('|') && SEPARATOR.test(next) ? cellsOf(line, renderCell) : []
    const columns = header.length > 1 ? cellsOf(next) : []

    if (header.length < 2 || columns.length !== header.length) {
      text.push(line)
      continue
    }

    flush()

    const start = i
    const rows: string[][] = []
    i += 2

    while (i < lines.length && (lines[i] ?? '').includes('|')) {
      if (tableRows) rows.push(fit(cellsOf(lines[i] ?? '', renderCell), header.length))
      i++
    }

    i--
    segments.push({ kind: 'table', header, align: columns.map(alignOf), rows, raw: lines.slice(start, i + 1).join('\n') })
  }

  flush()

  return segments
}

const DISPLAY_OPEN = /^\s*(\$\$|\\\[)(.*)$/

// A display formula starting on line `i`: where it ends and the TeX inside. One still
// streaming (no closing delimiter yet) is not one, so it stays text until it closes.
function displayMath(lines: readonly string[], i: number): { tex: string; end: number } | null {
  const line = lines[i] ?? ''

  const open = DISPLAY_OPEN.exec(line)

  if (open === null) {
    return null
  }

  const closer = open[1] === '$$' ? '$$' : '\\]'
  const rest = open[2] ?? ''
  const sameLine = rest.indexOf(closer)

  // Whole on one line, ` x `, with nothing but space after it.
  if (sameLine !== -1) {
    const tex = rest.slice(0, sameLine)

    return rest.slice(sameLine + closer.length).trim() === '' && tex.trim() !== '' ? { tex, end: i } : null
  }

  for (let j = i + 1; j < lines.length; j++) {
    const other = lines[j] ?? ''
    const at = other.indexOf(closer)

    if (at !== -1) {
      if (other.slice(at + closer.length).trim() !== '') {
        return null
      }

      const tex = [rest, ...lines.slice(i + 1, j), other.slice(0, at)].join('\n')

      return tex.trim() === '' ? null : { tex, end: j }
    }

    // A blank line ends a paragraph, and a formula with it.
    if (other.trim() === '') {
      return null
    }
  }

  return null
}

// Terminal cells a character takes: wide East Asian characters and emoji take two,
// combining marks, zero-width joiners and skin-tone modifiers none.
const WIDE: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f],
  [0x1f680, 0x1f6ff],
  [0x1f900, 0x1f9ff],
  [0x1fa70, 0x1faff],
  [0x20000, 0x3fffd],
]

export const charWidth = (char: string): number => {
  const code = char.codePointAt(0) ?? 0

  if (code < 0x80) return 1
  if (/\p{Mn}|\p{Me}|\u200d|[\ufe00-\ufe0f]|\p{Emoji_Modifier}/u.test(char)) {
    return 0
  }

  return WIDE.some(([from, to]) => code >= from && code <= to) ? 2 : 1
}

export function widthOf(text: string): number {
  let width = 0
  for (const char of text) width += charWidth(char)
  return width
}

// `text` cut to `width` cells, marked with an ellipsis where it lost text.
export const cutCell = (text: string, width: number): string => {
  if (widthOf(text) <= width) {
    return text
  }

  let kept = ''
  let used = 0

  for (const char of text) {
    const next = charWidth(char)

    if (used + next > width - 1) {
      break
    }

    kept += char
    used += next
  }

  return `${kept}…`
}

const tableWidths = new WeakMap<Table, number[]>()

function naturalWidths(table: Table): number[] {
  const previous = tableWidths.get(table)
  if (previous) return previous
  const widths = table.header.map(widthOf)
  for (const row of table.rows) {
    widths.forEach((width, column) => {
      widths[column] = Math.max(width, widthOf(row[column] ?? ''))
    })
  }
  tableWidths.set(table, widths)
  return widths
}

// Natural column widths, narrowed from the widest down until the table fits.
export function columnWidths(table: Table, maxWidth: number, gap: number): number[] {
  const widths = [...naturalWidths(table)]
  const budget = maxWidth - gap * (widths.length - 1)
  const total = widths.reduce((sum, width) => sum + width, 0)
  for (let excess = total - budget; excess > 0; excess--) {
    const widest = widths.indexOf(Math.max(...widths))

    if ((widths[widest] ?? 0) <= 3) {
      break
    }

    widths[widest] = (widths[widest] ?? 0) - 1
  }

  return widths
}

// Fit words to terminal cells, splitting words wider than the column.
export function wrapLines(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  let used = 0

  for (const word of text.split(/\s+/).filter(Boolean)) {
    const wordWidth = widthOf(word)
    if (line && used + 1 + wordWidth <= width) {
      line += ' ' + word
      used += wordWidth + 1
      continue
    }
    if (line) lines.push(line)
    line = ''
    used = 0
    if (wordWidth <= width) {
      line = word
      used = wordWidth
      continue
    }
    for (const char of word) {
      const cells = charWidth(char)
      if (line && used + cells > width) {
        lines.push(line)
        line = ''
        used = 0
      }
      line += char
      used += cells
    }
  }

  if (line || !lines.length) lines.push(line)
  return lines
}

export function padCell(text: string, width: number, align: Align): string {
  return padText(cutCell(text, width), width, align)
}

export function padText(text: string, width: number, align: Align = 'left'): string {
  const room = Math.max(0, width - widthOf(text))
  const left = align === 'right' ? room : align === 'center' ? Math.floor(room / 2) : 0
  return ' '.repeat(left) + text + ' '.repeat(room - left)
}

export function tableRules(widths: readonly number[]) {
  const spans = widths.map(width => '─'.repeat(width + 2))
  return {
    top: `┌${spans.join('┬')}┐`,
    middle: `├${spans.join('┼')}┤`,
    bottom: `└${spans.join('┴')}┘`,
  }
}

const tableText = new WeakMap<Table, string>()

// A table as it is drawn, boxed in monospace, for pasting where markdown does not render.
export function tableArt(table: Table): string {
  const cached = tableText.get(table)
  if (cached !== undefined) return cached
  const widths = naturalWidths(table)
  const { top, middle, bottom } = tableRules(widths)
  const row = (cells: readonly string[]) => `│${widths.map((width, col) => ` ${padCell(cells[col] ?? '', width, table.align[col] ?? 'left')} `).join('│')}│`

  const art = [top, row(table.header), middle, ...table.rows.map(row), bottom].join('\n')
  tableText.set(table, art)
  return art
}
