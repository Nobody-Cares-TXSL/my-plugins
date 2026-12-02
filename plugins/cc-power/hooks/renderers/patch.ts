import { fieldsOf } from './format'

type Hunk = { oldStart: number; newStart: number; lines: readonly string[] }

export type DiffInput = { path: string; hunks: readonly Hunk[] }

// A new file's patch can arrive empty: its content stands in as added lines.
export function hunksOf(output: unknown): DiffInput | null {
  const record = fieldsOf(output)
  const path = typeof record.filePath === 'string' ? record.filePath : ''
  const isNewFile = record.type === 'create'
  const patch = Array.isArray(record.structuredPatch) ? (record.structuredPatch as Hunk[]) : []

  if (path === '') {
    return null
  }

  if (patch.length > 0) {
    return { path, hunks: patch }
  }

  if (isNewFile && typeof record.content === 'string') {
    return { path, hunks: [{ oldStart: 0, newStart: 1, lines: record.content.split('\n').map(line => `+${line}`) }] }
  }

  return null
}

const HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/
const FILE_LINE = /^(?:diff |index |--- |\+\+\+ |similarity |rename |new file|deleted file)/

// The fence's hunks, or null when it holds no added or removed line. A fence without
// `@@` headers is one hunk numbered from 1.
export function fenceDiff(code: string): DiffInput | null {
  const lines = code.replace(/\n$/, '').split('\n')
  const path = /^\+\+\+ (?:b\/)?(.+)$/m.exec(code)?.[1]?.trim() ?? ''
  const hunks: Hunk[] = []
  let current: { oldStart: number; newStart: number; lines: string[] } | null = null

  for (const line of lines) {
    const header = HEADER.exec(line)

    if (header !== null) {
      current = { oldStart: Number(header[1]), newStart: Number(header[2]), lines: [] }
      hunks.push(current)
      continue
    }

    if (FILE_LINE.test(line) && (current === null || line.startsWith('diff '))) {
      continue
    }

    if (current === null) {
      current = { oldStart: 1, newStart: 1, lines: [] }
      hunks.push(current)
    }

    current.lines.push(/^[+\- \\]/.test(line) ? line : ` ${line}`)
  }

  const changes = hunks.some(hunk => hunk.lines.some(line => line.startsWith('+') || line.startsWith('-')))

  return changes ? { path: path === '/dev/null' ? '' : path, hunks } : null
}

// The code after the change: context and added lines, markers off.
export const newOnly = (diff: DiffInput): string =>
  diff.hunks
    .flatMap(hunk => hunk.lines.filter(line => !line.startsWith('-') && !line.startsWith('\\')).map(line => line.slice(1)))
    .join('\n')

