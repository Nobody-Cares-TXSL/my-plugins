import { codeWindow, displayName, loadPatch, parseDiff, parseStatus } from './diff.js'

const PANE = 'file-diff'
const BAND_COLOR = '#c7acec'
const BAND_WIDTH = 64
const FILE_LIST_ROW = 2
const clamp = (value, max) => Math.max(0, Math.min(value, max))
const FILTERS = [['all', '全部'], ['unstaged', '未暂存'], ['staged', '已暂存'], ['isUntracked', '未跟踪']]
const DIFF_COLORS = { '+': ['success', 'diffAdded'], '-': ['error', 'diffRemoved'] }

let copy
let files = []
let error = ''
let selected
let filter = 'all'
let trackpad = false
let x = 0, y = 0, fileStart = 0
let frame = { xMax: 0, yMax: 0, rows: 1 }
let listWindow = { rows: 0, max: 0 }

async function selectFile($, file) {
  const view = { file, message: '正在读取差异…' }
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
  x = clamp(nextX, frame.xMax)
  y = clamp(nextY, frame.yMax)
  $.ui.invalidate('ui.render')
}

function scrollFiles($, by) {
  const next = clamp(clamp(fileStart, listWindow.max) + by, listWindow.max)
  if (next === fileStart) return
  fileStart = next
  $.ui.invalidate('ui.render')
}

function drawCell(kit, width, item, gutter, offset, path, sourceLimit) {
  const { Box, Code, Text } = kit
  const room = Math.max(1, width - gutter.length)
  const window = item && codeWindow(item, offset, room, sourceLimit)
  const [color, fill] = DIFF_COLORS[item?.mark] ?? []
  const backgroundColor = filter === 'unstaged' ? fill : undefined
  return Box({ width, height: 1, flexDirection: 'row', backgroundColor, children: [
    Text({ color: backgroundColor ? undefined : color, dimColor: !color, children: [gutter] }),
    Box({ width: room, height: 1, overflow: 'hidden', children: window?.source ? [
      Box({ position: 'absolute', left: window.left, top: 0, width: window.width + 1, children: [
        Code({ source: window.source, path, wrap: 'truncate-end' }),
      ] }),
    ] : [] }),
  ] })
}

function drawDiff(kit, diff, columns, height, path) {
  const { Box, Text, Client } = kit
  const split = columns >= 66
  const rows = split ? diff.split : diff.inline
  const left = split ? Math.floor((columns - 1) / 2) : columns
  const right = columns - left - 1
  const digits = diff.digits
  const visible = Math.min(32, Math.max(1, height - 1))
  const codeColumns = Math.max(1, left - (split ? digits : 2 * digits + 1) - 3)
  frame = {
    rows: visible,
    xMax: Math.max(0, diff.width - codeColumns),
    yMax: Math.max(0, rows.length - visible),
  }
  const offset = clamp(x, frame.xMax)
  const top = clamp(y, frame.yMax)
  const showing = rows.slice(top, top + visible)
  const sourceSize = showing.reduce((total, row) => typeof row === 'string' ? total
    : total + (row[1]?.source.length ?? 0) + (split || !row[1] ? row[0]?.source.length ?? 0 : 0), 0)
  const sourceLimit = sourceSize <= 48_000 ? sourceSize : Math.floor(48_000 / (visible * (split ? 2 : 1)))
  const number = line => String(line?.number ?? '').padStart(digits)
  const gutter = line => number(line) + ' ' + (line?.mark ?? ' ') + ' '
  const base = filter === 'unstaged' ? '索引 → 工作区' : filter === 'staged' ? 'HEAD → 索引' : 'HEAD → 工作区'
  return [
    Box({ flexDirection: 'row', children: [
      Box({ width: left, children: [Text({ dimColor: true, children: [split ? '旧版 ' + base.split(' → ')[0] : '行内差异 · ' + base] })] }),
      split && Text({ dimColor: true, children: ['│ 新版 ' + base.split(' → ')[1]] }),
    ] }),
    Box({ flexDirection: 'column', width: columns, height: showing.length, children: [
      ...showing.map(row => {
        if (typeof row === 'string') return Text({ dimColor: true, wrap: 'truncate-end', children: [row] })
        const [oldLine, newLine] = row
        if (!split) return drawCell(kit, left, newLine ?? oldLine,
          number(oldLine) + ' ' + gutter(newLine ?? { mark: oldLine?.mark }), offset, path, sourceLimit)
        return Box({ flexDirection: 'row', children: [
          drawCell(kit, left, oldLine, gutter(oldLine), offset, path, sourceLimit),
          Text({ dimColor: true, children: ['│'] }),
          drawCell(kit, right, newLine, gutter(newLine), offset, path, sourceLimit),
        ] })
      }),
      frame.xMax > 0 && Box({ position: 'absolute', top: 0, left: 0, width: columns, height: showing.length, children: [
        Client({ key: 'diff-drag', module: './drag.js', width: columns, height: showing.length,
          props: { offset, max: frame.xMax, trackpad } }),
      ] }),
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
  on('ui.render', { component: 'AbovePrompt', plugin: [PANE, 'prompt-band'] }, async ($, e, next) => {
    const band = e.plugin === 'prompt-band'
    if (e.surface !== 'terminal' || e.props.isWorking || e.props.hasSurvey || e.props.view.agentId
      || (band && e.props.bodyColumns < BAND_WIDTH)) return next(e)
    const previous = await next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const button = Button({ key: 'open-file-diff', label: '文件差异', onPress: () => open($),
      ...(band ? { plain: true, children: [
        Text({ color: '#11111b', backgroundColor: BAND_COLOR, bold: true, children: [' \uf440 差异 '] }),
      ] } : {}),
    })
    if (!band) return Box({ flexDirection: 'column', children: [previous, button] })

    const joining = previous?.props?.key === 'powerline-strip'
    const first = joining ? { ...previous, children: previous.children.slice(0, -1) } : previous
    return Box({ key: 'powerline-strip', flexDirection: 'row', flexWrap: 'nowrap', children: [
      first,
      Text({
        color: joining ? previous.children.at(-1).props.color : BAND_COLOR,
        backgroundColor: joining ? BAND_COLOR : undefined,
        children: [joining ? '\ue0b0' : '\ue0b6'],
      }),
      Box({ key: 'powerline-file-diff', children: [button] }),
      Text({ color: BAND_COLOR, children: ['\ue0b4'] }),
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
    if (Number.isSafeInteger(data?.x)) scroll($, data.x, y)
    if (Number.isSafeInteger(data?.dx)) scroll($, x + data.dx, y)
    if (Number.isSafeInteger(data?.dy)) scroll($, x, y + data.dy)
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
    const body = diff?.inline.length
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
        diff?.inline.length > 0 && Button({ key: 'rows-prev', label: '↑', hotkey: 'k', plain: true, onPress: () => scroll($, x, y - frame.rows) }),
        diff?.inline.length > 0 && Button({ key: 'rows-next', label: '↓', hotkey: 'j', plain: true, onPress: () => scroll($, x, y + frame.rows) }),
      ].filter(Boolean) }),
      ...body,
    ].filter(Boolean) })
  })
}
