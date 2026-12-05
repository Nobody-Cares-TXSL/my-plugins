import type { EngineInterface, Register, RenderInput, ToolGroupCall } from 'claude-code'

import { codeBlock, copyTo, fitsBlock, richMarkdown, tableBlock } from './content'
import type { Drawing } from './content'
import { cached } from './renderers/cache'
import { commandSegments } from './renderers/command-output'
import { tableArt } from './renderers/markdown'
import { SHELLS } from './renderers/shell'
import { commandLine, shellCommandOf, toolRow } from './tool-view'
import { bodyOf } from './renderers/detail'
import type { Body } from './renderers/detail'
import { kindOf, isReadOrSearch } from './renderers/tools'

const disclosure = new Map<string, boolean>()
const duration = new Map<string, number>()
const results = new Map<string, Body>()
const MAX_RESULTS = 32
let cwd = ''

function drawing($: EngineInterface, e: RenderInput): Drawing {
  const ui = $.ui.resolve(e) as Drawing['ui']
  const scope = e.component + ':' + e.requestId + ':'
  return {
    ui,
    columns: e.viewport?.columns ?? 100,
    open: (key, initial = false) => disclosure.get(scope + key) ?? initial,
    toggle: (key, initial = false) => {
      const id = scope + key
      const open = !(disclosure.get(id) ?? initial)
      if (open === initial) disclosure.delete(id)
      else disclosure.set(id, open)
      $.ui.invalidate('ui.render')
    },
    copy: copyTo($),
  }
}

// ToolUse and ToolResult carry the same finalized result. Retain only recent parsed bodies.
function toolBody(call: Pick<ToolGroupCall, 'tool_use_id' | 'tool' | 'output' | 'isErrored'>, isRunning = false) {
  const { tool_use_id, tool, output, isErrored } = call
  if (isRunning || output === undefined || !tool_use_id) return bodyOf(tool, output, isErrored, isRunning, cwd)
  return cached(results, tool_use_id, () => bodyOf(tool, output, isErrored, false, cwd), MAX_RESULTS)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    cwd = await $.session.cwd()
    return next(e)
  })

  on('session.end', (_$, e, next) => {
    disclosure.clear()
    duration.clear()
    results.clear()
    cwd = ''
    return next(e)
  })

  on('tool.call', async (_$, e, next) => {
    if (kindOf(e.tool) === null) return next(e)
    const start = Date.now()
    const result = await next(e)
    duration.set(e.tool_use_id, Date.now() - start)
    return result
  })

  on('ui.render', { component: 'ToolUse', surface: 'terminal' }, async ($, e, next) => {
    const body = toolBody(e.props, e.props.isRunning)
    if (body.kind === 'stock' && (body.stockRow || e.props.isExpanded)) {
      const command = shellCommandOf(e.props.tool, e.props.input)
      if (!command) return next(e)
      const ctx = drawing($, e)
      return ctx.ui.Box({ flexDirection: 'column', children: [await next(e), commandLine(ctx, command, e.props.tool.toLowerCase())] })
    }
    return toolRow(drawing($, e), e.props, body, cwd, duration.get(e.props.tool_use_id), e.props.isExpanded)
  })

  on('ui.render', { component: 'ToolResult', surface: 'terminal' }, ($, e, next) => {
    return toolBody(e.props).kind === 'stock' ? next(e) : $.ui.resolve(e).Box({})
  })

  on('ui.render', { component: 'ToolGroup', surface: 'terminal' }, async ($, e, next) => {
    const { calls, isCallsOnly, isActive, isExpanded } = e.props
    if (isExpanded || isActive) return next(e)
    const expanded = () => next({ ...e, props: { ...e.props, isExpanded: true } })
    if (calls.some(call => {
      if (!(call.isErrored || SHELLS.has(call.tool))) return false
      const body = toolBody(call, call.isRunning)
      return body.kind !== 'stock' || !body.stockRow
    })) {
      return expanded()
    }
    if (!isCallsOnly || calls.length < 2
      || calls.some(call => !isReadOrSearch(call.tool))) return next(e)
    const read = calls.filter(call => call.tool === 'Read').length
    const search = calls.length - read
    const ctx = drawing($, e)
    const key = 'group-details'
    const open = ctx.open(key)
    const label = [read ? `Read ${read}` : '', search ? `Search ${search}` : ''].filter(Boolean).join(' · ')
    const control = ctx.ui.Button({
      key, label: (open ? '▾ ' : '▸ ') + label,
      plain: true, onPress: () => ctx.toggle(key),
    })
    if (!open) return control
    return ctx.ui.Box({ flexDirection: 'column', children: [
      control, await expanded(),
    ] })
  })

  on('ui.render', { component: 'AssistantMessage', surface: 'terminal' }, (_$, e, next) => {
    if (e.props.isSummary || !fitsBlock(e.props.text, e.viewport?.columns ?? 100)) return next(e)
    const text = richMarkdown(e.props.text)
    return next(text === e.props.text ? e : { ...e, props: { ...e.props, text } })
  })

  on('ui.render', { component: 'CodeBlock', surface: 'terminal' }, ($, e, next) => {
    const { isClosed, source, language } = e.props
    if (!isClosed || !fitsBlock(source, e.viewport?.columns ?? 100)) return next(e)
    return codeBlock(drawing($, e), 'code', source, language) ?? next(e)
  })

  on('ui.render', { component: 'CommandOutput', surface: 'terminal' }, ($, e, next) => {
    const { text, command, isErrored } = e.props
    if (isErrored || !fitsBlock(text, e.viewport?.columns ?? 100)) return next(e)
    const segments = commandSegments(text, command)
    if (!segments) return next(e)
    const ctx = drawing($, e)
    const { Box, Markdown, Text } = ctx.ui
    return Box({ flexDirection: 'column', children: segments.map((segment, i) => {
      const key = 'command-' + i
      switch (segment.kind) {
        case 'text': return Markdown({ text: segment.text })
        case 'table': return tableBlock(ctx, key, segment) ?? Text({ children: [tableArt(segment)] })
        case 'math': return codeBlock(ctx, key, segment.tex, 'math')
        case 'code': return codeBlock(ctx, key, segment.code, segment.lang)
      }
    }) })
  })
}
