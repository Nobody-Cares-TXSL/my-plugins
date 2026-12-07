import type { RenderElement, ToolGroupCall } from 'claude-code'

import { copyButton, diffBlock, foldButton, previewLines } from './content'
import type { Drawing } from './content'
import { chunksOf, clean, DETAIL_LINES, inputFields, MAX_VISIBLE } from './renderers/detail'
import type { Body } from './renderers/detail'
import { fieldsOf, formatMs } from './renderers/format'
import { foldLines, linesOf, SHELLS, shellStatus } from './renderers/shell'
import { kindOf, summarize, toolLabel } from './renderers/tools'

const ICONS = { run: '>', read: '▤', write: '✎', search: '⌕', web: '↗', mcp: '•' }
const HEAD = 8
const TAIL = 4
const COMMAND_PREVIEW = 9_000
// Claude's Code limit applies to the entire drawing.
const MAX_DRAWING = 100_000

function textRows(ctx: Drawing, key: string, text: string, color?: string) {
  const { Text } = ctx.ui
  const lines = clean(text).split('\n')
  const shown = previewLines(ctx, key, lines, DETAIL_LINES)
  const fold = foldButton(ctx, key, lines.length - DETAIL_LINES)
  const rows = [Text({ color, children: [shown.join('\n').slice(0, MAX_VISIBLE)] })]
  if (fold) rows.push(fold)
  if (text.length > MAX_VISIBLE) rows.push(copyButton(ctx, key + '-copy', text, 'Copy full output'))
  return rows
}

export function shellCommandOf(tool: string, input: unknown) {
  if (!SHELLS.has(tool)) return ''
  const command = fieldsOf(input).command
  return typeof command === 'string' ? command : ''
}

export function commandLine(ctx: Drawing, command: string, language: string) {
  const { Box, Code, Text } = ctx.ui
  const text = clean(command)
  const oversized = text.length > MAX_DRAWING
  const source = oversized ? text.slice(0, COMMAND_PREVIEW) + '\n…' : text
  return Box({ paddingLeft: 2, children: [
    Text({ dimColor: true, children: [language === 'powershell' ? 'PS> ' : '$ '] }),
    Box({ flexGrow: 1, flexDirection: 'column', minWidth: 0, children: [
      ...(oversized ? [copyButton(ctx, 'shell-command-copy', command, 'Copy full command')] : []),
      Code({ source, language, wrap: 'wrap' }),
    ] }),
  ] })
}

function sectionRule({ ui: { Box, Text }, columns }: Drawing, label: string) {
  const stroke = (text: string) => Text({ color: 'inactive', children: [text] })
  return Box({ height: 1, children: [
    stroke(`── ${label} `),
    Box({ width: 0, flexGrow: 1, height: 1, overflow: 'hidden', children: [stroke('─'.repeat(columns))] }),
  ] })
}

export function toolRow(ctx: Drawing, call: ToolGroupCall, body: Body, cwd: string, elapsed?: number, expanded = false) {
  const { Box, Button, Text } = ctx.ui
  const { tool, input, isRunning, isErrored, isInterrupted } = call
  const kind = kindOf(tool)
  const shell = SHELLS.has(tool)
  const separated = kind === 'web' || kind === 'mcp'
  const key = 'tool-details'
  // Failures open initially, and the user's own click can close them again.
  const defaultOpen = isErrored || (expanded && !shell)
  const open = ctx.open(key, defaultOpen)
  const command = shellCommandOf(tool, input)
  const target = shell ? '' : clean(summarize(tool, input, cwd))
  const diff = body.stats
  const header = [
    isRunning ? '…' : isErrored ? '✗' : isInterrupted ? '–' : kind === null ? '•' : ICONS[kind],
    clean(toolLabel(tool)),
    target,
    diff ? `+${diff.added} −${diff.removed}` : '',
    !isRunning && elapsed !== undefined ? formatMs(elapsed) : '',
  ].filter(Boolean).join('  ')
  const summary = Box({ columnGap: 1, children: [
    Button({ key, label: open ? '▾' : '▸', plain: true, onPress: () => ctx.toggle(key, defaultOpen) }),
    Text({ color: isErrored ? 'error' : undefined, wrap: 'truncate-end', children: [header] }),
  ] })
  const children = [summary]
  if (command) children.push(commandLine(ctx, command, tool.toLowerCase()))
  if (open) {
    const args = inputFields(tool, input, cwd)
      .filter(field => !command || field.label !== 'command')
      .map(field => clean(`${field.label}: ${field.value}`)).join('\n')
    const details = args ? [
      ...(separated ? [sectionRule(ctx, '参数')] : []), ...textRows(ctx, 'tool-args-fold', args),
    ] : []
    if (!shell) {
      const rows = resultRows(ctx, body)
      if (separated && rows.length) details.push(sectionRule(ctx, '结果'))
      details.push(...rows)
    }
    if (details.length) children.push(Box({ flexDirection: 'column', paddingLeft: 2, children: details }))
  }
  if (body.kind === 'shell') children.push(...shellRows(ctx, body.result, isErrored))
  return Box({
    flexDirection: 'column',
    ...(shell ? { borderStyle: 'single', borderColor: 'inactive' } : {}),
    children,
  })
}

function resultRows(ctx: Drawing, body: Body): RenderElement[] {
  const { Code, Text } = ctx.ui
  switch (body.kind) {
    case 'file': {
      const key = 'tool-file-fold'
      const lines = body.text.split('\n')
      const shown = previewLines(ctx, key, lines, DETAIL_LINES)
      const chunks = chunksOf(shown.join('\n').slice(0, MAX_VISIBLE).split('\n'), body.startLine)
      const rows = chunks.map(chunk => Code({
        source: chunk.text, path: body.path, startLine: chunk.startLine, wrap: 'truncate-end',
      }))
      const fold = foldButton(ctx, key, lines.length - DETAIL_LINES)
      if (fold) rows.push(fold)
      rows.push(copyButton(ctx, 'tool-file-copy', body.text))
      return rows
    }
    case 'matches':
      return [
        ...(body.note ? [Text({ dimColor: true, children: [body.note] })] : []),
        ...textRows(ctx, 'tool-matches-fold', body.lines.join('\n')),
      ]
    case 'diff': return [diffBlock(ctx, 'tool-diff', body.source, body.diff, undefined, body.source)]
    case 'text':
      return textRows(ctx, 'tool-text-fold', body.text, body.isError ? 'error' : undefined)
    default:
      return []
  }
}

function shellRows(ctx: Drawing, result: Extract<Body, { kind: 'shell' }>['result'], failed: boolean) {
  const { Box, Text } = ctx.ui
  const { stdout, stderr } = linesOf(result)
  const status = shellStatus(result, failed)
  const key = 'shell-fold'
  const open = ctx.open(key)
  const hidden = Math.max(stdout.length - HEAD - TAIL, failed ? 0 : stderr.length - HEAD - TAIL)
  const lines = (stream: typeof stdout, expand: boolean) => {
    const shown = expand ? stream : foldLines(stream, HEAD, TAIL)
    let text = ''
    for (const [index, line] of shown.entries()) {
      if (index) text += '\n'
      text += typeof line === 'string' ? clean(line) : `… ${line.fold} lines …`
      if (text.length >= MAX_VISIBLE) return text.slice(0, MAX_VISIBLE)
    }
    return text
  }
  const controls = foldButton(ctx, key, hidden > 1 ? hidden : 0)
  const children = stdout.length || stderr.length ? [sectionRule(ctx, '输出')] : []
  if (stdout.length) children.push(Text({ children: [lines(stdout, open)] }))
  if (stderr.length) {
    children.push(Text({ dimColor: true, children: ['stderr'] }))
    children.push(Text({ color: 'error', children: [lines(stderr, open || failed)] }))
  }
  const copy = result.stdout || result.stderr ? ctx.ui.Button({
    key: 'shell-copy', label: 'Copy', plain: true,
    onPress: () => ctx.copy([result.stdout, result.stderr].filter(Boolean).join('\n')),
  }) : undefined
  children.push(Box({ columnGap: 2, children: [
    Text({ color: status.tone === 'ok' ? 'success' : status.tone === 'err' ? 'error' : 'warning',
      bold: true, children: [status.text] }),
    ...(controls ? [controls] : []),
    ...(copy ? [copy] : []),
  ] }))
  return children
}
