import type { RenderElement, ToolGroupCall } from 'claude-code'

import { copyButton, diffBlock, foldButton, previewLines } from './content'
import type { Drawing } from './content'
import { chunksOf, clean, DETAIL_LINES, inputFields, MAX_VISIBLE } from './renderers/detail'
import type { Body } from './renderers/detail'
import { diffstat, formatMs } from './renderers/format'
import { foldLines, linesOf, SHELLS, shellStatus } from './renderers/shell'
import { kindOf, summarize, toolLabel } from './renderers/tools'

const ICONS = { run: '>', read: '▤', write: '✎', search: '⌕', web: '↗', mcp: '•' }
const HEAD = 8
const TAIL = 4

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

export function toolRow(ctx: Drawing, call: ToolGroupCall, body: Body, cwd: string, elapsed?: number, expanded = false) {
  const { Box, Button, Text } = ctx.ui
  const { tool, input, isRunning, isErrored, isInterrupted, output } = call
  const kind = kindOf(tool)
  const key = 'tool-details'
  // Failures open initially, and the user's own click can close them again.
  const defaultOpen = isErrored || (expanded && !SHELLS.has(tool))
  const open = ctx.open(key, defaultOpen)
  const target = clean(summarize(tool, input, cwd))
  const diff = diffstat(output)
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
  if (open) {
    const args = inputFields(tool, input, cwd).map(field => clean(`${field.label}: ${field.value}`)).join('\n')
    const details = args ? textRows(ctx, 'tool-args-fold', args) : []
    if (!SHELLS.has(tool)) details.push(...resultRows(ctx, body))
    if (details.length) children.push(Box({ flexDirection: 'column', paddingLeft: 2, children: details }))
  }
  if (body.kind === 'shell') children.push(shellRow(ctx, body.result, isErrored))
  return Box({ flexDirection: 'column', children })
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

function shellRow(ctx: Drawing, result: Extract<Body, { kind: 'shell' }>['result'], failed: boolean) {
  const { Box, Text } = ctx.ui
  const { stdout, stderr } = linesOf(result)
  const status = shellStatus(result, failed)
  const key = 'shell-fold'
  const open = ctx.open(key)
  const hidden = Math.max(stdout.length - HEAD - TAIL, failed ? 0 : stderr.length - HEAD - TAIL)
  const lines = (stream: typeof stdout, expand: boolean) => {
    const shown = expand ? stream : foldLines(stream, HEAD, TAIL)
    return shown.map(line => 'fold' in line ? `… ${line.fold} lines …` : clean(line.text)).join('\n').slice(0, MAX_VISIBLE)
  }
  const controls = foldButton(ctx, key, hidden > 1 ? hidden : 0)
  const children = [Text({ color: status.tone === 'ok' ? 'success' : status.tone === 'err' ? 'error' : 'warning',
    bold: true, children: [status.text] })]
  if (stdout.length) children.push(Text({ children: [lines(stdout, open)] }))
  if (stderr.length) {
    children.push(Text({ dimColor: true, children: ['stderr'] }))
    children.push(Text({ color: 'error', children: [lines(stderr, open || failed)] }))
  }
  if (controls) children.push(controls)
  const combined = [result.stdout, result.stderr].filter(Boolean).join('\n')
  if (combined) children.push(copyButton(ctx, 'shell-copy', combined))
  return Box({ flexDirection: 'column', borderStyle: 'round', borderColor: 'inactive', children })
}
