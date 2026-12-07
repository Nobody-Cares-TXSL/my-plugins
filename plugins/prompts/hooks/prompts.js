const PANE = 'prompt-library'
// 给 agent/人看的说明文件，不是提示词，按文件名（不区分大小写）跳过
const META_FILES = ['claude.md', 'agents.md', 'readme.md']

// 这些值只用于当前面板；重新打开命令时从磁盘加载，不保存用户数据。
const READ_BATCH = 32
const PAGE_SIZE = 100
// shortcut: preview the first 90,000 characters until the host supports larger drawings.
const PREVIEW_LIMIT = 90_000
const emptyLibrary = (loading = false) => ({ directory: '', prompts: [], folders: [''], problem: '', loading, match: null })
const pathOf = (directory, file) => (directory === '/' ? '/' : directory + '/') + file

let library = emptyLibrary()
let query = ''
let selected = ''
let folder = ''
let notice = ''
let page = 0
let preview = false

function frontmatterOf(text) {
  const open = /^\uFEFF?---[ \t]*\r?\n/.exec(text)
  if (!open) return { frontmatter: null, bodyStart: 0 }
  const rest = text.slice(open[0].length)
  const close = /(?:^|\r?\n)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(rest)
  if (!close) return { frontmatter: null, bodyStart: 0 }
  return {
    frontmatter: rest.slice(0, close.index).replace(/\r\n/g, '\n'),
    bodyStart: open[0].length + close.index + close[0].length,
  }
}

async function listPrompts($, loading, relative, files, errors) {
  if (library !== loading) return
  const root = loading.directory
  let entries
  try {
    entries = await $.fs.list(relative ? pathOf(root, relative) : root)
  } catch (error) {
    errors.push((relative || root) + '：' + error.message)
    return
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (library !== loading) return
    if (entry.isLink) continue
    const file = relative ? relative + '/' + entry.name : entry.name
    if (entry.kind === 'dir') {
      loading.folders.push(file)
      await listPrompts($, loading, file, files, errors)
    } else if (entry.kind === 'file' && /\.md$/i.test(entry.name) && !META_FILES.includes(entry.name.toLowerCase())) {
      files.push({ file, folder: relative, name: entry.name.replace(/\.md$/i, '') })
    }
  }
}

async function readPrompt($, root, entry) {
  try {
    const text = await $.fs.read(pathOf(root, entry.file))
    if (!text.trim()) return {}
    const name = text.match(/^#\s+(.+)$/m)?.[1].trim() ?? entry.name
    return { prompt: {
      ...entry, name, text, ...frontmatterOf(text),
      search: (name + '\n' + entry.file + '\n' + text).toLowerCase(),
    } }
  } catch (error) {
    return { error: entry.file + '：' + error.message }
  }
}

function startLoading() {
  const loading = emptyLibrary(true)
  library = loading
  notice = ''
  return loading
}

async function loadLibrary($, configuredDirectory, loading = startLoading()) {
  $.ui.invalidate('ui.render')
  try {
    let directory = configuredDirectory.trim()
    if (directory.startsWith('~/')) {
      const home = await $.env.get('HOME')
      if (!home) throw new Error('无法读取 HOME，请将 Prompt 库目录配置为绝对路径。')
      directory = home + directory.slice(1)
    }
    if (!directory.startsWith('/')) {
      throw new Error('请将 Prompt 库目录配置为绝对路径，或使用 ~/ 开头的路径。')
    }
    loading.directory = directory.replace(/\/+$/, '') || '/'
    if (!await $.fs.exists(loading.directory)) {
      throw new Error('目录不存在：' + loading.directory + '。请创建目录并放入 Markdown 提示词。')
    }
    const files = []
    const errors = []
    await listPrompts($, loading, '', files, errors)
    for (let i = 0; i < files.length && library === loading; i += READ_BATCH) {
      const results = await Promise.all(files.slice(i, i + READ_BATCH).map(entry => readPrompt($, loading.directory, entry)))
      if (library !== loading) return false
      for (const { prompt, error } of results) {
        if (prompt) loading.prompts.push(prompt)
        if (error) errors.push(error)
      }
      if (i % (READ_BATCH * 4) === 0 && i + READ_BATCH < files.length) $.ui.invalidate('ui.render')
    }
    loading.problem = errors.join('\n')
  } catch (error) {
    loading.problem = error.message
  }
  if (library !== loading) return false
  if (!loading.folders.includes(folder)) {
    folder = ''
    page = 0
  }
  loading.loading = false
  $.ui.invalidate('ui.render')
  return true
}

function matchingPrompts() {
  const keyword = query.trim().toLowerCase()
  const { prompts, match } = library
  if (match?.count === prompts.length && match.keyword === keyword && match.folder === folder) return match.items
  const items = prompts.filter(prompt => keyword ? prompt.search.includes(keyword) : prompt.folder === folder)
  library.match = { count: prompts.length, keyword, folder, items }
  return items
}

async function fillText($, text, done, mode) {
  try {
    const result = await $.prompt.fill({ text, mode })
    if (result.isFilled) {
      notice = done + '。面板保持打开，可继续选择提示词。'
      $.ui.invalidate('ui.render')
    } else {
      $.ui.toast('当前无法填入输入框，请关闭其他对话框后重试。')
    }
  } catch (error) {
    $.ui.toast('填入失败：' + error.message)
  }
}

async function openLibrary($, configuredDirectory, args = '') {
  query = args.trim()
  selected = ''
  folder = ''
  page = 0
  preview = false
  const loaded = startLoading()
  const surfaces = await $.session.surfaces()
  if (library !== loaded) return {}
  if (!surfaces.includes('terminal') && !surfaces.includes('desktop')) {
    if (!await loadLibrary($, configuredDirectory, loaded)) return {}
    const { prompts, problem, directory } = loaded
    const names = (query ? matchingPrompts() : prompts).map(prompt => '- ' + prompt.name + ' (' + prompt.file + ')')
    library = emptyLibrary()
    return { text: [problem, 'Prompt 库：' + directory, ...names,
      '请在 Claude Code 终端或 Desktop 中使用 /prompts 打开面板并填入输入框。',
    ].filter(Boolean).join('\n') }
  }
  const pane = await $.ui.open({ id: PANE, title: 'Prompt Library', placement: 'full', focus: true, closeOnEscape: true })
  if (library !== loaded) return {}
  if (pane.isPlaced) await loadLibrary($, configuredDirectory, loaded)
  else library = emptyLibrary()
  return {}
}

export function register(on, options) {
  const configuredDirectory = options.promptsDirectory || '~/.claude/prompts'

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompts',
      description: '搜索、预览本地 Markdown 提示词，并填入输入框',
      argumentHint: '[关键词]',
      immediate: true,
    })
    return next(e)
  })

  on('command.run', { command: 'prompts' }, ($, e) => openLibrary($, configuredDirectory, e.args || ''))

  on('ui.render', { component: 'powerlineSegments', plugin: 'prompts', surface: 'terminal' }, ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const color = '#89dceb'
    return Box({ children: [
      Box({ backgroundColor: color, children: [
        Button({ key: 'open-prompts', label: 'prompts', plain: true, onPress: () => openLibrary($, configuredDirectory), children: [
          Text({ color: '#11111b', backgroundColor: color, bold: true, children: [' \ueb8a prompts '] }),
        ] }),
      ] }),
    ] })
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closing = library
    const result = await next(e)
    if (!result?.deny && library === closing) library = emptyLibrary()
    return result
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE || (e.surface !== 'terminal' && e.surface !== 'desktop')) {
      return next(e)
    }
    const { Box, Text, Input, Code, Markdown, Button } = $.ui.resolve(e)
    const { prompts, folders, directory, problem, loading } = library
    const redrawFromTop = async () => {
      $.ui.invalidate('ui.render')
      if (e.props.scroll.offset > 0) await $.ui.scroll({ in: PANE, to: 'start' })
    }
    const search = value => {
      if (query === value) return
      query = value
      page = 0
      preview = false
      return redrawFromTop()
    }
    const matches = matchingPrompts()
    const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE))
    const index = Math.min(page, pageCount - 1)
    const shown = matches.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE)
    const current = shown.find(prompt => prompt.file === selected) || shown[0]
    const keyword = query.trim()
    const childFolders = keyword || preview ? [] : folders.filter(path => path && path.slice(0, Math.max(0, path.lastIndexOf('/'))) === folder)
    const navigate = path => {
      folder = path
      query = ''
      selected = ''
      notice = ''
      page = 0
      return redrawFromTop()
    }
    const metadata = current?.frontmatter?.trim()
      ? Code({ source: current.frontmatter, language: 'yaml' })
      : current && Text({ dimColor: true, children: [current.frontmatter === null ? '文件未包含完整的开头 frontmatter。' : 'frontmatter 为空。'] })
    const body = preview && current ? current.text.slice(current.bodyStart, current.bodyStart + PREVIEW_LIMIT) : ''
    const content = preview && current ? [
      Text({ bold: true, children: [current.name + ' · ' + current.file] }),
      metadata,
      body ? Markdown({ text: body }) : Text({ dimColor: true, children: ['正文为空。'] }),
      current.text.length > current.bodyStart + PREVIEW_LIMIT && Text({ dimColor: true, children: ['正文预览已达显示上限，填入仍使用全文。'] }),
    ] : [
      Text({ children: [keyword ? '搜索全部文件夹' : '当前文件夹：/' + folder] }),
      folder && Button({ key: 'parent-folder', label: '返回上一级', onPress: () => navigate(folder.slice(0, Math.max(0, folder.lastIndexOf('/')))) }),
      ...childFolders.map(path => Button({
        key: 'folder:' + path, label: '[目录] ' + path.split('/').pop(), plain: true, onPress: () => navigate(path),
      })),
      ...shown.map(prompt => Button({
        key: 'prompt:' + prompt.file,
        label: (prompt.file === current.file ? '> ' : '  ') + prompt.name + ' · ' + prompt.file,
        plain: true,
        onPress: () => { selected = prompt.file; notice = ''; $.ui.invalidate('ui.render') },
      })),
      !shown.length && !loading && Text({ children: [keyword ? '没有匹配的提示词。' : '当前文件夹暂无提示词，可进入子文件夹或放入非空 .md 文件后刷新。'] }),
      metadata,
    ]

    return Box({ flexDirection: 'column', children: [
      Text({ bold: true, children: ['Prompt Library'] }),
      directory && Text({ dimColor: true, children: [directory] }),
      Input({
        key: 'search', label: '搜索', placeholder: '名称、文件名或内容',
        value: query, autoFocus: true, submitLabel: '搜索',
        onInput: search, onSubmit: search,
      }),
      Text({ dimColor: true, children: ['匹配 ' + matches.length + ' / ' + prompts.length + (loading ? ' · 正在加载…' : '')] }),
      !preview && pageCount > 1 && Box({ gap: 1, children: [
        index > 0 && Button({ key: 'prev-page', label: '上一页', onPress: () => { page = index - 1; return redrawFromTop() } }),
        Text({ children: ['第 ' + (index + 1) + ' / ' + pageCount + ' 页'] }),
        index + 1 < pageCount && Button({ key: 'next-page', label: '下一页', onPress: () => { page = index + 1; return redrawFromTop() } }),
      ] }),
      Box({ flexDirection: 'column', ...(e.surface === 'terminal' ? { overflowY: 'scroll' } : {}), children: [
        problem && Text({ color: 'yellow', children: [problem] }),
        ...content,
      ] }),
      notice && Text({ color: 'green', children: [notice] }),
      current && Box({ gap: 1, children: [
        Button({ key: 'preview', label: preview ? '返回列表' : '正文预览',
          onPress: () => { preview = !preview; return redrawFromTop() } }),
        ...[['insert', '插入光标处'], ['append', '追加到末尾'], ['replace', '替换输入内容']].map(([mode, label]) =>
          Button({ key: mode, onPress: () => fillText($, current.text, '已填入：' + current.name, mode), children: [label] })),
        Button({ key: 'path', onPress: () => fillText($, pathOf(directory, current.file), '已插入路径：' + current.file, 'insert'), children: ['插入文件路径'] }),
      ] }),
      Box({ gap: 1, children: [
        Button({ key: 'refresh', onPress: () => loadLibrary($, configuredDirectory), children: ['刷新'] }),
        Button({ key: 'close', onPress: () => $.ui.close({ id: PANE }), children: ['关闭'] }),
      ] }),
    ] })
  })
}
