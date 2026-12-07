import type { ElementTable, EngineInterface, RenderElement } from 'claude-code'

import { cached } from './renderers/cache'
import { chartArt } from './renderers/chart-art'
import { clean, unifiedDiff } from './renderers/detail'
import { columnWidths, mapOutsideFences, padText, splitReply, tableArt, tableRules, wrapLines } from './renderers/markdown'
import type { Table } from './renderers/markdown'
import { inlineMathCell, inlineMathLine, mathArt, parseTex } from './renderers/math'
import { mermaidArt } from './renderers/mermaid-art'
import type { Art, Tone } from './renderers/mermaid-art'
import { diagramHeader, frontmatterOf } from './renderers/mermaid-lex'
import { parseMermaid } from './renderers/mermaid'
import { fenceDiff, newOnly } from './renderers/patch'
import type { DiffInput } from './renderers/patch'

type Ui = ElementTable<'terminal'>
export type Drawing = {
  ui: Ui
  columns: number
  open: (key: string, initial?: boolean) => boolean
  toggle: (key: string, initial?: boolean) => void
  copy: (text: string) => Promise<void>
}

const CODE_LINES = 24
const TABLE_ROWS = 14
const TABLE_EDGE = '#ffffff'
const TABLE_HEADER_RULE = '#38bdf8'
const diagrams = new Map<string, Art | null>()
const formulas = new Map<string, string[]>()
const tables = new Map<string, Table | null>()
const replies = new Map<string, string>()
const SERIES = ['suggestion', 'success', 'warning', 'permission', 'planMode', 'error']

export function copyTo($: EngineInterface) {
  return async (text: string) => {
    const result = await $.ui.copy({ text, surface: 'terminal' })
    if (!result.isCopied) $.ui.toast('无法复制到剪贴板')
  }
}

export function copyButton(ctx: Drawing, key: string, text: string, label = 'Copy') {
  return ctx.ui.Button({ key, label, plain: true, onPress: () => ctx.copy(text) })
}

export function previewLines<T>(ctx: Drawing, key: string, lines: readonly T[], limit: number): readonly T[] {
  return ctx.open(key) ? lines : lines.slice(0, limit)
}

export function foldButton(ctx: Drawing, key: string, hidden: number) {
  if (hidden <= 0) return undefined
  return ctx.ui.Button({
    key, label: ctx.open(key) ? '▴ less' : `▾ ${hidden} more`,
    plain: true, dimColor: true, onPress: () => ctx.toggle(key),
  })
}

function card(ctx: Drawing, key: string, label: string, source: string, rows: RenderElement[], controls: RenderElement[] = []) {
  const { Box, Text } = ctx.ui
  return Box({ flexDirection: 'column', borderStyle: 'round', borderColor: 'inactive', children: [
    Box({ columnGap: 2, children: [
      Text({ bold: true, children: [label] }),
      copyButton(ctx, key + '-copy', source),
      ...controls,
    ] }),
    ...rows,
  ] })
}

function visibleDiff(diff: DiffInput, count: number): DiffInput {
  let remaining = count
  const hunks = []
  for (const hunk of diff.hunks) {
    if (remaining <= 0) break
    const lines = hunk.lines.slice(0, remaining)
    hunks.push({ ...hunk, lines })
    remaining -= lines.length
  }
  return { ...diff, hunks }
}

export function diffBlock(ctx: Drawing, key: string, source: string, diff: DiffInput, language?: string, fullSource?: string): RenderElement {
  const foldKey = key + '-fold'
  const size = diff.hunks.reduce((n, hunk) => n + hunk.lines.length, 0)
  const showAll = size <= CODE_LINES || ctx.open(foldKey)
  const visible = showAll ? (fullSource ?? clean(unifiedDiff(diff))) : clean(unifiedDiff(visibleDiff(diff, CODE_LINES)))
  const code = ctx.ui.Code({
    source: visible, format: 'diff',
    path: diff.path || undefined, language, wrap: 'truncate-end',
  })
  const extra = copyButton(ctx, key + '-copy-new', newOnly(diff), 'Copy new')
  const fold = foldButton(ctx, foldKey, size - CODE_LINES)
  return card(ctx, key, diff.path ? 'diff · ' + clean(diff.path) : 'diff', source,
    fold ? [code, fold] : [code], [extra])
}

function sourceBlock(ctx: Drawing, key: string, source: string, language: string) {
  const foldKey = key + '-fold'
  const lines = clean(source).split('\n')
  const text = previewLines(ctx, foldKey, lines, CODE_LINES).join('\n')
  const code = ctx.ui.Code({ source: text, language: language || undefined, startLine: 1 })
  const fold = foldButton(ctx, foldKey, lines.length - CODE_LINES)
  return card(ctx, key, language || 'code', source, fold ? [code, fold] : [code])
}

export function tableBlock(ctx: Drawing, key: string, table: Table) {
  const foldKey = key + '-fold'
  const framed = table.raw !== undefined
  const gap = framed ? 3 : 2
  const budget = ctx.columns - (framed ? 6 : 2)
  const widths = columnWidths(table, budget, gap)
  const width = widths.reduce((total, value) => total + value, 0) + gap * (widths.length - 1)
  if (width > budget) return undefined
  const { Box, Text } = ctx.ui
  const edge = (glyph = '│') => Text({ color: TABLE_EDGE, children: [glyph] })
  const lines = (cells: readonly string[], bold = false) => {
    const columns = widths.map((width, i) => wrapLines(clean(cells[i] ?? ''), Math.max(width, 1)))
    return Array.from({ length: Math.max(...columns.map(col => col.length)) }, (_, row) => {
      const padded = widths.map((width, col) => padText(columns[col]?.[row] ?? '', width, table.align[col]))
      const children = framed ? [
        ...padded.flatMap(cell => [edge(), ' ' + cell + ' ']), edge(),
      ] : [padded.join('  ').trimEnd()]
      return Text({ bold, children })
    })
  }
  const shown = previewLines(ctx, foldKey, table.rows, TABLE_ROWS)
  let body: RenderElement[]
  if (framed) {
    const { top, middle, bottom } = tableRules(widths)
    const gridRule = edge(middle)
    const headerRule = Text({ children: [
      edge(middle.slice(0, 1)),
      Text({ color: TABLE_HEADER_RULE, children: [middle.slice(1, -1)] }),
      edge(middle.slice(-1)),
    ] })
    body = [
      edge(top),
      ...lines(table.header, true),
      headerRule,
      ...shown.flatMap((row, index) => [
        ...(index ? [gridRule] : []),
        ...lines(row),
      ]),
      edge(bottom),
    ]
  } else {
    body = [
      ...lines(table.header, true),
      Text({ color: TABLE_HEADER_RULE, children: ['─'.repeat(width)] }),
      ...shown.flatMap(row => lines(row)),
    ]
  }
  const fold = foldButton(ctx, foldKey, table.rows.length - TABLE_ROWS)
  return Box({ alignSelf: 'flex-start', flexDirection: 'column', children: [
    Box({ flexDirection: 'column', width: width + (framed ? 4 : 0), children: body }),
    Box({ columnGap: 2, children: [copyButton(ctx, key + '-copy', table.raw ?? tableArt(table), '复制'), ...(fold ? [fold] : [])] }),
  ] })
}

function diagram(source: string, columns: number): Art | null {
  if (source.length > 8_000) return null
  return cached(diagrams, `${columns}:${source}`, () => {
    const { title, lines } = frontmatterOf(source)
    const start = diagramHeader(lines)
    const art = mermaidArt(title, lines, start, columns)
    if (art) return art
    const chart = parseMermaid(title, lines, start)
    return chart ? chartArt(chart, columns) : null
  })
}

function diagramColor(tone: Tone | null | undefined): string | undefined {
  if (tone === 'muted') return 'inactive'
  if (tone === 'title') return 'suggestion'
  if (!tone || typeof tone !== 'object') return undefined
  if ('slot' in tone) return tone.slot === 'err' ? 'error' : tone.slot === 'ok' ? 'success' : 'suggestion'
  const index = 'box' in tone ? tone.box : tone.series
  return SERIES[index % SERIES.length]
}

export function codeBlock(ctx: Drawing, key: string, source: string, language: string): RenderElement | undefined {
  const columns = ctx.columns - 4
  const { Text } = ctx.ui
  if (language === 'cc-power-table') {
    const table = cached(tables, source, () =>
      splitReply(source, { renderCell: inlineMathCell }).find(segment => segment.kind === 'table') ?? null)
    return table ? tableBlock(ctx, key, table) : undefined
  }
  if ((language === 'math' || language === 'cc-power-math') && source.length <= 8_000) {
    const lines = cached(formulas, `${columns}:${source}`, () => mathArt(parseTex(source), columns))
    return card(ctx, key, 'math', source, lines.map(line => Text({ wrap: 'truncate-end', children: [line || ' '] })))
  }
  if (language === 'mermaid') {
    const art = diagram(source, columns)
    if (art) {
      const rows = art.rows.map(runs => Text({ wrap: 'truncate-end', children: runs.map(run =>
        Text({ color: diagramColor(run.tone), backgroundColor: diagramColor(run.back), children: [clean(run.text)] }),
      ) }))
      return card(ctx, key, art.title ? `${art.kind} · ${clean(art.title)}` : art.kind, source, rows)
    }
  }
  if (language === 'diff' || language === 'patch' || language.startsWith('diff-')) {
    const diff = fenceDiff(source)
    if (diff) return diffBlock(ctx, key, source, diff, language.startsWith('diff-') ? language.slice(5) : undefined)
  }
  return sourceBlock(ctx, key, source, language)
}

// Let Claude's own AssistantMessage pipeline (including html-link) keep the reply;
// only the tables and display formulas are advertised as terminal CodeBlock sites.
export function richMarkdown(text: string): string {
  if (!/[|$\\]|^\s*(?:>\s*\[!|[-*+]\s+\[[ xX]\])/m.test(text)) return text
  return cached(replies, text, () => rewriteMarkdown(text))
}

function rewriteMarkdown(text: string): string {
  const segments = splitReply(text, { math: true, tableRows: false })
  let changed = false
  const blocks = segments.map(segment => {
    switch (segment.kind) {
      case 'text': {
        const rendered = prose(segment.text)
        changed ||= rendered !== segment.text
        return rendered
      }
      case 'code': return segment.raw
      case 'math':
        changed = true
        return fence('cc-power-math', segment.tex)
      case 'table':
        changed = true
        return fence('cc-power-table', segment.raw ?? '')
    }
  })
  return changed ? blocks.join('\n\n') : text
}

function prose(text: string) {
  return mapOutsideFences(text, line => inlineMathLine(line)
    .replace(/^(\s*>\s*)\[!(note|tip|important|warning|caution)\](\s*)/i, '$1**$2** $3')
    .replace(/^(\s*[-*+]\s+)\[([ xX])\](?=\s)/, (_whole, prefix, checked) => prefix + (checked === ' ' ? '☐' : '☑')))
}

function fence(language: string, source: string) {
  const ticks = '`'.repeat(Math.max(3, ...Array.from(source.matchAll(/`+/g), run => run[0].length + 1)))
  return `${ticks}${language}\n${source}\n${ticks}`
}

export function fitsBlock(source: string, columns: number) {
  return source.length <= 20_000 && columns >= 20
}
