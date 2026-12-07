// Terminal width ranges adapted from cc-split-diff-view (MIT).
const WIDE = /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f200}-\u{1faff}\u{20000}-\u{3fffd}]/u
const ZERO_WIDTH = /^[\p{Mark}\u200d]+$/u
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const ASCII = /^[ -~]*$/
const SIMPLE_WIDE = /^[ -~\u3000\u3400-\u9fff\uff01-\uff60]*$/
const CHECKPOINT_CELLS = 64

function cells(text) {
  if (ZERO_WIDTH.test(text)) return 0
  return WIDE.test(text) || /\p{Emoji_Presentation}|\ufe0f/u.test(text) ? 2 : 1
}

function lineMetrics(source) {
  if (ASCII.test(source)) return { columns: source.length }
  // Record safe grapheme boundaries so horizontal scroll can skip the start of long lines.
  const checkpoints = [[0, 0]]
  let columns = 0
  let next = CHECKPOINT_CELLS
  // Plain Han and full-width characters occupy two cells and each is one grapheme.
  if (SIMPLE_WIDE.test(source)) {
    for (let index = 0; index < source.length; index++) {
      if (columns >= next) {
        checkpoints.push([columns, index])
        next = columns + CHECKPOINT_CELLS
      }
      columns += source.charCodeAt(index) < 0x80 ? 1 : 2
    }
    return { columns, checkpoints }
  }
  for (const { segment, index } of graphemes.segment(source)) {
    if (columns >= next) {
      checkpoints.push([columns, index])
      next = columns + CHECKPOINT_CELLS
    }
    columns += cells(segment)
  }
  return { columns, checkpoints }
}

function checkpointAt(points, column) {
  let left = 0, right = points.length
  while (left + 1 < right) {
    const mid = Math.floor((left + right) / 2)
    if (points[mid][0] <= column) left = mid
    else right = mid
  }
  return left
}

export const clamp = (value, max) => Math.max(0, Math.min(value, max))

export function displayName(path) {
  return path.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '�')
}

export function parseDiff(patch) {
  const rows = []
  let oldLine, newLine
  let width = 0, lastNumber = 0
  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (header) {
      oldLine = Number(header[1])
      newLine = Number(header[2])
      rows.push('── ' + header[0])
      continue
    }
    if (oldLine === undefined) continue
    const mark = line[0]
    if (mark === '\\') {
      rows.push('⏎ 无行尾换行')
      continue
    }
    if (mark !== ' ' && mark !== '-' && mark !== '+') {
      oldLine = undefined
      continue
    }
    const source = line.slice(1).replace(/\r$/, '').replace(/\t/g, '    ')
      .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu, '�')
    const oldNumber = mark === '+' ? null : oldLine++
    const newNumber = mark === '-' ? null : newLine++
    const metrics = lineMetrics(source)
    rows.push({ oldNumber, newNumber, source, mark, ...metrics })
    width = Math.max(width, metrics.columns)
    lastNumber = Math.max(lastNumber, oldNumber ?? 0, newNumber ?? 0)
  }
  return { rows, width, digits: String(lastNumber).length }
}

export function codeWindow({ source, columns: width, checkpoints }, offset, columns) {
  if (offset >= width) return ''
  if (offset === 0 && width <= columns) return source
  if (!checkpoints) return source.slice(offset, offset + columns)
  const end = offset + columns
  const [startColumn, startIndex] = checkpoints[checkpointAt(checkpoints, offset)]
  const afterEnd = checkpoints[checkpointAt(checkpoints, end) + 1]?.[1]
  let column = startColumn, text = ''
  for (const { segment } of graphemes.segment(source.slice(startIndex, afterEnd))) {
    const next = column + cells(segment)
    const visible = Math.min(end, next) - Math.max(offset, column)
    if (visible > 0) {
      // Fill the visible half of a wide character with a space.
      text += column >= offset && next <= end ? segment : ' '.repeat(visible)
    }
    if (next >= end) break
    column = next
  }
  return text
}

function isRelativePath(path) {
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
