import { displayName, loadPatch, parseDiff, parseStatus } from './diff.js'
import { drawRows } from './diff-view.js'

const PANE = 'file-diff'
const BAND_COLOR = '#c7acec'
const FILE_LIST_ROW = 2
const clamp = (value, max) => Math.max(0, Math.min(value, max))
const FILTERS = [['all', '全部'], ['unstaged', '未暂存'], ['staged', '已暂存'], ['isUntracked', '未跟踪']]

let copy
let files = []
let error = ''
let selected
let filter = 'all'
let trackpad = false
let x = 0, y = 0, fileStart = 0
let fileRevision = 0, scrollRevision = 0
let frame = { xMax: 0, yMax: 0, rows: 1 }
let listWindow = { rows: 0, max: 0 }

async function selectFile($, file) {
  const view = { file, revision: ++fileRevision, message: '正在读取差异…' }
  selected = view
  x = y = 0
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

function listedFiles(category) {
  return category === 'all' ? files : files.filter(file => file[category])
}

async function updateSelection($, previous) {
  const listed = listedFiles(filter)
  const file = listed.find(file => file.path === previous) ?? listed[0]
  if (file) await selectFile($, file)
  else {
    selected = undefined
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
    files = parseStatus(result.stdout)
    error = ''
    await updateSelection($, previous)
  } catch (err) {
    error = err.message
    files = []
    selected = undefined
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
  const column = clamp(nextX, frame.xMax)
  const row = clamp(nextY, frame.yMax)
  if (column === x && row === y) return
  if (column !== x) scrollRevision++
  x = column
  y = row
  $.ui.invalidate('ui.render')
}

function scrollFiles($, by) {
  const next = clamp(clamp(fileStart, listWindow.max) + by, listWindow.max)
  if (next === fileStart) return
  fileStart = next
  $.ui.invalidate('ui.render')
}

function drawDiff(kit, diff, columns, height, path) {
  const { Box, Text, Client } = kit
  const { rows, digits } = diff
  const visible = Math.min(32, Math.max(1, height - 1))
  const codeColumns = Math.max(1, columns - 2 * digits - 4)
  frame = {
    rows: visible,
    xMax: Math.max(0, diff.width - codeColumns),
    yMax: Math.max(0, rows.length - visible),
  }
  const offset = clamp(x, frame.xMax)
  const top = clamp(y, frame.yMax)
  const showing = rows.slice(top, top + visible)
  const view = { rows: showing, columns, codeColumns, digits, path, unstaged: filter === 'unstaged' }
  // shortcut: render oversized diffs in the host to keep Client props under the SDK limit.
  const local = frame.xMax > 0 && JSON.stringify(view).length <= 48_000
  const client = frame.xMax > 0 && Client({
    key: 'diff-drag', module: './drag.js', width: columns, height: showing.length,
    props: { offset, max: frame.xMax, trackpad, fileRevision: selected.revision, scrollRevision, view: local ? view : null },
  })
  const base = filter === 'unstaged' ? '索引 → 工作区' : filter === 'staged' ? 'HEAD → 索引' : 'HEAD → 工作区'
  return [
    Text({ dimColor: true, children: ['行内差异 · ' + base] }),
    Box({ flexDirection: 'column', width: columns, height: showing.length, children: [
      ...(local ? [client] : drawRows(kit, view, offset)),
      !local && client && Box({ position: 'absolute', top: 0, left: 0, width: columns, height: showing.length, children: [client] }),
    ].filter(Boolean) }),
  ]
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
    const { Box, Button } = $.ui.resolve(e)
    const button = Button({ key: 'open-file-diff', label: 'diff', onPress: () => open($) })
    return Box({ flexDirection: 'column', children: [previous, button] })
  })
  on('ui.render', { component: 'powerlineSegments', plugin: 'file-diff', surface: 'terminal' }, ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    return Box({ children: [
      Box({ backgroundColor: BAND_COLOR, children: [
        Button({ key: 'open-file-diff', label: 'diff', onPress: () => open($), plain: true, children: [
          Text({ color: '#11111b', backgroundColor: BAND_COLOR, bold: true, children: [' \uf440 diff '] }),
        ] }),
      ] }),
    ] })
  })

  on('ui.scroll', { component: 'Pane', requestId: PANE }, ($, e) => {
    const row = e.pointer?.row
    if (row >= FILE_LIST_ROW && row < FILE_LIST_ROW + listWindow.rows) scrollFiles($, e.by)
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
    if (!data || data.fileRevision !== selected?.revision || data.scrollRevision !== scrollRevision) return {}
    if (Number.isSafeInteger(data.x)) {
      const column = clamp(data.x, frame.xMax)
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
    const listed = listedFiles(filter)
    const size = Math.min(8, Math.max(1, height - 9))
    const max = Math.max(0, listed.length - size)
    const first = clamp(fileStart, max)
    const shownFiles = listed.slice(first, first + size)
    listWindow = { rows: shownFiles.length, max }
    const diff = selected?.diff
    const body = diff?.rows.length
      ? drawDiff(kit, diff, columns, height - shownFiles.length - 3, displayName(selected.file.path))
      : [Text({ dimColor: !error, children: [error || selected?.message || (files.length ? '此分类没有文件' : '工作区干净')] })]
    // Fill the pane so Claude still routes wheel input when the selected diff is short.
    return Box({ flexDirection: 'column', minHeight: max > 0 ? height : undefined, children: [
      Box({ flexDirection: 'row', columnGap: 1, height: 1, overflow: 'hidden', children: [
        Text({ bold: true, children: ['文件差异'] }),
        Button({ key: 'refresh', label: '刷新', hotkey: 'r', plain: true, onPress: () => refresh($) }),
        Button({ key: 'close', label: '关闭', role: 'dismiss', plain: true, onPress: () => $.ui.close({ id: PANE }) }),
      ] }),
      Box({ flexDirection: 'row', columnGap: 1, height: 1, overflow: 'hidden', children: FILTERS.map(([category, name]) => {
        const label = name + ' ' + listedFiles(category).length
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
        label: displayName(file.path),
        plain: true,
        onPress: () => selectFile($, file),
        children: [Text({ wrap: 'truncate-end', bold: file === selected?.file, children: [
          (file === selected?.file ? '› ' : '  ') + displayName(file.path)
          + (file.isUntracked ? '  未跟踪' : file.staged && file.unstaged ? '  已暂存 · 未暂存'
            : file.staged ? '  已暂存' : '  未暂存'),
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
