// Split-row pairing and terminal width ranges adapted from cc-split-diff-view (MIT).
const WIDE = /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f200}-\u{1faff}\u{20000}-\u{3fffd}]/u
const ZERO_WIDTH = /^[\p{Mark}\u200d]+$/u
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const ASCII = /^[ -~]*$/

function cells(text) {
  if (ZERO_WIDTH.test(text)) return 0
  return WIDE.test(text) || /\p{Emoji_Presentation}|\ufe0f/u.test(text) ? 2 : 1
}

function displayWidth(text) {
  if (ASCII.test(text)) return text.length
  let width = 0
  for (const { segment } of graphemes.segment(text)) width += cells(segment)
  return width
}

export function displayName(path) {
  return path.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '�')
}

function cell(number, text, mark) {
  const source = text.replace(/\r$/, '').replace(/\t/g, '    ')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu, '�')
  return { number, source, mark, width: displayWidth(source) }
}

export function parseDiff(patch) {
  const split = [], inline = []
  let oldLine, newLine
  let removed = [], added = []
  let width = 0, lastNumber = 0
  function flush() {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      split.push([removed[i], added[i]])
    }
    removed = []
    added = []
  }
  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (header) {
      flush()
      oldLine = Number(header[1])
      newLine = Number(header[2])
      const label = '── ' + header[0]
      split.push(label)
      inline.push(label)
      continue
    }
    if (oldLine === undefined) continue
    const mark = line[0]
    if (mark === '\\') {
      flush()
      const label = '⏎ 无行尾换行'
      split.push(label)
      inline.push(label)
      continue
    }
    if (mark !== ' ' && mark !== '-' && mark !== '+') {
      flush()
      oldLine = undefined
      continue
    }
    const left = mark === '+' ? undefined : cell(oldLine++, line.slice(1), mark)
    const right = mark === '-' ? undefined : cell(newLine++, line.slice(1), mark)
    inline.push([left, right])
    if (mark === '-') removed.push(left)
    else if (mark === '+') added.push(right)
    else {
      flush()
      split.push([left, right])
    }
    width = Math.max(width, (left ?? right).width)
    lastNumber = Math.max(lastNumber, left?.number ?? 0, right?.number ?? 0)
  }
  flush()
  return { split, inline, width, digits: String(lastNumber).length }
}

// shortcut: over-budget source is highlighted in windows, until the native Code API supports a viewport.
export function codeWindow({ source, width }, offset, columns, sourceLimit) {
  if (offset >= width) return { source: '', width: 0, left: 0 }
  if (source.length <= sourceLimit) return { source, width, left: -offset }
  const start = Math.max(0, offset - 256)
  const end = offset + columns + 8
  if (ASCII.test(source)) {
    const text = source.slice(start, end)
    return { source: text, width: text.length, left: start - offset }
  }
  let column = 0, first = 0, text = ''
  for (const { segment } of graphemes.segment(source)) {
    const next = column + cells(segment)
    if (next > start) {
      if (!text) first = column
      text += segment
    }
    column = next
    if (column >= end) break
  }
  return { source: text, width: column - first, left: first - offset }
}

export function isRelativePath(path) {
  return typeof path === 'string' && !/^[A-Za-z]:/.test(path)
    && path.split(/[\\/]/).every(part => part && part !== '.' && part !== '..')
}

export function parseStatus(status) {
  const records = status.split('\0')
  const files = []
  for (let i = 0; i < records.length - 1; i++) {
    const [index, worktree] = records[i]
    const path = records[i].slice(3)
    const renamedFrom = /[RC]/.test(index + worktree) ? records[++i] : undefined
    if (!isRelativePath(path) || (renamedFrom && !isRelativePath(renamedFrom))) continue
    const isUntracked = index === '?' && worktree === '?'
    files.push({
      path, renamedFrom, isUntracked,
      staged: !isUntracked && index !== ' ',
      unstaged: !isUntracked && worktree !== ' ',
    })
  }
  return files
}

export async function loadPatch($, copy, file, filter) {
  const git = ['git', '--no-pager', '--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-textconv']
  const base = copy.revision ? 'HEAD' : '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
  const comparison = filter === 'staged' ? ['--cached'] : filter === 'unstaged' ? [] : [base]
  const argv = file.isUntracked
    ? [...git, '--no-index', '--', '/dev/null', './' + file.path]
    : [...git, '--find-renames', ...comparison,
        '--', ...(file.renamedFrom ? [file.renamedFrom] : []), file.path]
  const process = $.process.spawn({ argv, cwd: copy.root, env: { LC_ALL: 'C' } })
  const chunks = []
  for await (const chunk of process) {
    if (chunk.stream === 'stdout') chunks.push(chunk.text)
  }
  const { code } = await process.result
  if (code !== 0 && !(file.isUntracked && code === 1)) throw new Error('无法读取文件差异')
  return chunks.join('')
}
