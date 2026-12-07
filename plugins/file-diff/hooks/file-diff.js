import { clamp, displayName, loadPatch, parseDiff, parseStatus } from './diff.js'
import { drawRows } from './diff-view.js'

const PANE = 'file-diff'
const BAND_COLOR = '#c7acec'
const HEADER_ROWS = 2
const FOOTER_ROWS = 1
const DIFF_LABEL_ROWS = 1
const MIN_DIFF_ROWS = 5
const CLIENT_VIEW_LIMIT = 48_000
const FILTERS = [
  ['all', '全部', 'HEAD → 工作区'],
  ['unstaged', '未暂存', '索引 → 工作区'],
  ['staged', '已暂存', 'HEAD → 索引'],
  ['isUntracked', '未跟踪', '新文件'],
]
const BASE = Object.fromEntries(FILTERS.map(([id, , base]) => [id, base]))

let copy
let lists = fileLists([])
let error = ''
let selected
let filter = 'all'
let trackpad = false
let x = 0, y = 0, fileStart = 0
let fileRevision = 0, scrollRevision = 0
let layout

async function selectFile($, file) {
  const view = { file, revision: ++fileRevision, message: '正在读取差异…' }
  selected = view
  x = y = 0
  layout = undefined
  $.ui.invalidate('ui.render')
  try {
    const patch = await loadPatch($, copy, file, filter)
    view.diff = parseDiff(patch)
    view.message = patch.includes('\nBinary files ') ? '二进制文件' : '此文件没有文本差异'
  } catch (err) {
    view.message = err.message
  }
  if (selected === view) $.ui.invalidate('ui.render')
}

function fileLists(files) {
  const lists = { all: files, unstaged: [], staged: [], isUntracked: [] }
  for (const file of files) {
    file.label = displayName(file.path)
    if (file.unstaged) lists.unstaged.push(file)
    if (file.staged) lists.staged.push(file)
    if (file.isUntracked) lists.isUntracked.push(file)
  }
  return lists
}

function fileStatus(file) {
  if (file.isUntracked) return '未跟踪'
  if (!file.staged) return '未暂存'
  return file.unstaged ? '已暂存 · 未暂存' : '已暂存'
}

async function updateSelection($, previous) {
  const listed = lists[filter]
  const file = listed.find(file => file.path === previous) ?? listed[0]
  if (file) await selectFile($, file)
  else {
    selected = undefined
    layout = undefined
    $.ui.invalidate('ui.render')
  }
}

async function refresh($) {
  const previous = selected?.file.path
  try {
    copy = await $.vcs.detect({ path: await $.session.cwd() })
    if (!copy || copy.vcs !== 'git') throw new Error('请在 Git 工作区中打开文件差异')
    const result = await $.process.run([
      'git', '--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all',
    ], { cwd: copy.root })
    if (result.exitCode !== 0 || result.isStdoutTruncated) throw new Error('无法读取完整的 Git 工作区状态')
    lists = fileLists(parseStatus(result.stdout))
    error = ''
    await updateSelection($, previous)
  } catch (err) {
    error = err.message
    lists = fileLists([])
    selected = undefined
    layout = undefined
    $.ui.invalidate('ui.render')
  }
}

async function open($) {
  filter = 'all'
  fileStart = 0
  await $.ui.open({ id: PANE, title: '文件差异', focus: true, closeOnEscape: true, rows: 28, columns: 100 })
  await refresh($)
}

function scroll($, nextX, nextY) {
  if (!layout) return
  const column = clamp(nextX, layout.xMax)
  const row = clamp(nextY, layout.yMax)
  if (column === x && row === y) return
  if (column !== x) scrollRevision++
  x = column
  y = row
  $.ui.invalidate('ui.render')
}

function scrollFiles($, by) {
  if (!layout) return
  const { listMax } = layout
  // Clamp the previous position first in case the window grew since the last scroll.
  const next = clamp(clamp(fileStart, listMax) + by, listMax)
  if (next === fileStart) return
  fileStart = next
  $.ui.invalidate('ui.render')
}

function paneLayout(diff, columns, height, listed) {
  const available = height - HEADER_ROWS - FOOTER_ROWS - DIFF_LABEL_ROWS
  const listSize = Math.min(8, Math.max(1, available - MIN_DIFF_ROWS))
  const listMax = Math.max(0, listed.length - listSize)
  const fileRows = Math.min(listSize, listed.length)
  const rows = Math.min(32, Math.max(1, available - fileRows))
  const codeColumns = Math.max(1, columns - 2 * (diff?.digits ?? 1) - 4)
  return {
    listSize, listMax, fileRows, rows, codeColumns,
    xMax: Math.max(0, (diff?.width ?? 0) - codeColumns),
    yMax: Math.max(0, (diff?.rows.length ?? 0) - rows),
  }
}

function diffWindow(selection, columns, frame, top) {
  const cached = selection.window
  const { rows, digits } = selection.diff
  const end = Math.min(rows.length, top + frame.rows)
  if (cached?.top === top && cached.view.columns === columns && cached.view.rows.length === end - top) return cached
  const view = {
    rows: rows.slice(top, end), columns, codeColumns: frame.codeColumns, digits,
    path: selection.file.label, unstaged: filter === 'unstaged',
  }
  // shortcut: oversized windows use the host renderer until Client props accept more.
  const local = frame.xMax > 0
    && view.rows.reduce((chars, row) => chars + (typeof row === 'string' ? row.length : row.source.length), 0) <= CLIENT_VIEW_LIMIT
    && JSON.stringify(view).length <= CLIENT_VIEW_LIMIT
  return selection.window = { top, view, local }
}

function drawDiff(kit, selection, columns, frame) {
  const { Box, Text, Client } = kit
  const offset = clamp(x, frame.xMax)
  const { view, local } = diffWindow(selection, columns, frame, clamp(y, frame.yMax))
  const height = view.rows.length
  const client = frame.xMax > 0 && Client({
    key: 'diff-drag', module: './drag.js', width: columns, height,
    props: { offset, max: frame.xMax, trackpad, fileRevision: selection.revision, scrollRevision, view: local ? view : null },
  })
  return [
    Text({ dimColor: true, children: ['行内差异 · ' + BASE[filter]] }),
    Box({ flexDirection: 'column', width: columns, height, children: [
      ...(local ? [client] : drawRows(kit, view, offset)),
      !local && client && Box({ position: 'absolute', top: 0, left: 0, width: columns, height, children: [client] }),
    ].filter(Boolean) }),
  ]
}

function openButton($, kit, inBand = false) {
  const { Button, Text } = kit
  return Button({
    key: 'open-file-diff', label: 'diff', onPress: () => open($),
    ...(inBand ? { plain: true, children: [
      Text({ color: '#11111b', backgroundColor: BAND_COLOR, bold: true, children: [' \uf440 diff '] }),
    ] } : {}),
  })
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    trackpad = (await $.env.get('FILE_DIFF_TRACKPAD')) === '1'
    await $.command.register({ name: PANE, description: '查看 Git 工作区相对于 HEAD 的文件差异' })
    return next(e)
  })
  on('command.run', { command: PANE }, async $ => {
    if (!(await $.session.surfaces()).includes('terminal')) return { text: '请在 Claude Code 终端中使用 /file-diff' }
    await open($)
    return {}
  })
  on('ui.render', { component: 'AbovePrompt', plugin: PANE, surface: 'terminal' }, async ($, e, next) => {
    if (e.props.isWorking || e.props.hasSurvey || e.props.view.agentId) return next(e)
    const previous = await next(e)
    const kit = $.ui.resolve(e)
    return kit.Box({ flexDirection: 'column', children: [previous, openButton($, kit)] })
  })
  on('ui.render', { component: 'powerlineSegments', plugin: 'file-diff', surface: 'terminal' }, ($, e) => {
    const kit = $.ui.resolve(e)
    return kit.Box({ children: [
      kit.Box({ backgroundColor: BAND_COLOR, children: [openButton($, kit, true)] }),
    ] })
  })

  on('ui.scroll', { component: 'Pane', requestId: PANE }, ($, e) => {
    const row = e.pointer?.row
    if (!layout) return {}
    if (row >= HEADER_ROWS && row < HEADER_ROWS + layout.fileRows) scrollFiles($, e.by)
    else scroll($, x, y + e.by * (e.pointer ? 3 : 1))
    return {}
  })
  on('ui.key', { component: 'Pane', requestId: PANE, key: ['up', 'down', 'left', 'right'] }, ($, e, next) => {
    if (e.ctrl && e.meta && (e.key === 'left' || e.key === 'right')) {
      scroll($, x + (e.key === 'left' ? -12 : 12), y)
      return {}
    }
    if (e.shift && (e.key === 'up' || e.key === 'down')) {
      scrollFiles($, e.key === 'up' ? -1 : 1)
      return {}
    }
    return next(e)
  })
  on('ui.message', { component: 'Pane', requestId: PANE, element: 'diff-drag' }, ($, e) => {
    const data = e.data
    if (!layout || !data || data.fileRevision !== selected?.revision || data.scrollRevision !== scrollRevision) return {}
    if (Number.isSafeInteger(data.x)) {
      const column = clamp(data.x, layout.xMax)
      if (column !== x) {
        x = column
        if (!data.local) $.ui.invalidate('ui.render')
      }
    }
    if (Number.isSafeInteger(data.dy)) scroll($, x, y + data.dy)
    return {}
  })
  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const kit = $.ui.resolve(e)
    const { Box, Text, Button } = kit
    const { bodyColumns: columns, scroll: { bodyRows: height } } = e.props
    const listed = lists[filter]
    const diff = selected?.diff
    // Input events need the dimensions of the most recently drawn pane.
    const frame = layout = paneLayout(diff, columns, height, listed)
    const max = frame.listMax
    const first = clamp(fileStart, max)
    const shownFiles = listed.slice(first, first + frame.listSize)
    const body = diff?.rows.length
      ? drawDiff(kit, selected, columns, frame)
      : [Text({ dimColor: !error, children: [error || selected?.message || (lists.all.length ? '此分类没有文件' : '工作区干净')] })]
    // Fill the pane so Claude still routes wheel input when the selected diff is short.
    return Box({ flexDirection: 'column', minHeight: max > 0 ? height : undefined, children: [
      Box({ flexDirection: 'row', columnGap: 1, height: 1, overflow: 'hidden', children: [
        Text({ bold: true, children: ['文件差异'] }),
        Button({ key: 'refresh', label: '刷新', hotkey: 'r', plain: true, onPress: () => refresh($) }),
        Button({ key: 'close', label: '关闭', role: 'dismiss', plain: true, onPress: () => $.ui.close({ id: PANE }) }),
      ] }),
      Box({ flexDirection: 'row', columnGap: 1, height: 1, overflow: 'hidden', children: FILTERS.map(([category, name]) => {
        const label = name + ' ' + lists[category].length
        return Button({ key: 'filter-' + category, plain: true, label, children: [
          Text({ bold: filter === category, underline: filter === category, children: [label] }),
        ], onPress: async () => {
          if (filter === category) return
          filter = category
          fileStart = 0
          await updateSelection($, selected?.file.path)
        } })
      }) }),
      ...shownFiles.map((file, index) => Button({
        key: 'file-' + (first + index),
        label: file.label,
        plain: true,
        onPress: () => selectFile($, file),
        children: [Text({ wrap: 'truncate-end', bold: file === selected?.file, children: [
          (file === selected?.file ? '› ' : '  ') + file.label + '  ' + fileStatus(file),
        ] })],
      })),
      Box({ flexDirection: 'row', columnGap: 1, children: [
        max > 0 && Text({ dimColor: true, children: ['文件 ' + (first + 1) + '–' + (first + shownFiles.length) + ' / ' + listed.length] }),
        diff?.rows.length > 0 && Button({ key: 'rows-prev', label: '↑', hotkey: 'k', plain: true, onPress: () => scroll($, x, y - frame.rows) }),
        diff?.rows.length > 0 && Button({ key: 'rows-next', label: '↓', hotkey: 'j', plain: true, onPress: () => scroll($, x, y + frame.rows) }),
      ].filter(Boolean) }),
      ...body,
    ].filter(Boolean) })
  })
}
