import { cached } from './cache'
import { firstLine, stripAnsi } from './format'
import { splitReply } from './markdown'
import type { Segment, Table } from './markdown'
import { inlineMathCell } from './math'

// What a slash command printed, as the segments a reply is drawn from: its own tables and
// fences, or a run of `key: value` lines (`/cost`, `/status`) as a two-column table. Null
// when there is nothing to draw, so the row keeps Claude Code's drawing.

const PAIR = /^\s*([^:|`]{1,40}?):\s+(\S.*?)\s*$/
const commands = new Map<string, Segment[] | null>()

const pairOf = (line: string): [string, string] | null => {
  const match = PAIR.exec(line)

  return match === null ? null : [(match[1] ?? '').trim(), match[2] ?? '']
}

function pairTables(text: string, command: string): Segment[] {
  const segments: Segment[] = []
  let prose: string[] = []
  let pairs: [string, string][] = []

  const flushProse = () => {
    if (prose.join('\n').trim() !== '') {
      segments.push({ kind: 'text', text: prose.join('\n') })
    }

    prose = []
  }

  // One pair alone reads better as the line it was.
  const flushPairs = () => {
    if (pairs.length >= 2) {
      flushProse()
      const table: Table = { kind: 'table', header: [command, ''], align: ['left', 'left'], rows: pairs }
      segments.push(table)
    } else {
      prose.push(...pairs.map(([key, value]) => `${key}: ${value}`))
    }

    pairs = []
  }

  for (const line of text.split('\n')) {
    const pair = pairOf(line)

    if (pair !== null) {
      pairs.push(pair)
      continue
    }

    flushPairs()
    prose.push(line)
  }

  flushPairs()
  flushProse()

  return segments
}

export function commandSegments(raw: string, command: string): Segment[] | null {
  return cached(commands, `${command.length}:${command}${raw}`, () => splitCommand(raw, command))
}

function splitCommand(raw: string, command: string): Segment[] | null {
  const cleaned = stripAnsi(raw)
  const prefix = command + ': '
  const hasPairPrefix = command && cleaned.startsWith(prefix) && pairOf(firstLine(cleaned).slice(prefix.length))
  const text = hasPairPrefix ? cleaned.slice(prefix.length) : cleaned
  const split = splitReply(text, { renderCell: inlineMathCell })

  if (split.some(segment => segment.kind !== 'text')) {
    return split
  }

  const paired = pairTables(text, command === '' ? 'output' : command)

  return paired.some(segment => segment.kind === 'table') ? paired : null
}
