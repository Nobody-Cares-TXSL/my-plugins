const PANE = 'prompt-library'
// 给 agent/人看的说明文件，不是提示词，按文件名（不区分大小写）跳过
const META_FILES = ['claude.md', 'agents.md', 'readme.md']

// 这些值只用于当前面板；重新打开命令时从磁盘加载，不保存用户数据。
const READ_BATCH = 16
const emptyLibrary = () => ({ directory: '', prompts: [], folders: [''], problem: '' })
const pathOf = (directory, file) => (directory === '/' ? '/' : directory + '/') + file

let library = emptyLibrary()
let query = ''
let selected = ''
let folder = ''
let notice = ''

function extractFrontmatter(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (!/^---[ \t]*$/.test(lines[0])) return null
  for (let index = 1; index < lines.length; index += 1) {
    if (/^(---|\.\.\.)[ \t]*$/.test(lines[index])) {
      return lines.slice(1, index).join('\n')
    }
  }
  return null
}

async function listPrompts($, root, relative, folders, files, errors) {
  let entries
  try {
    entries = await $.fs.list(relative ? pathOf(root, relative) : root)
  } catch (error) {
    errors.push((relative || root) + '：' + error.message)
    return
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isLink) continue
    const file = relative ? relative + '/' + entry.name : entry.name
    if (entry.kind === 'dir') {
      folders.push(file)
      await listPrompts($, root, file, folders, files, errors)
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
      ...entry, name, text, frontmatter: extractFrontmatter(text),
      search: (name + '\n' + entry.file + '\n' + text).toLowerCase(),
    } }
  } catch (error) {
    return { error: entry.file + '：' + error.message }
  }
}

async function loadLibrary($, configuredDirectory) {
  const loading = emptyLibrary()
  library = loading
  notice = ''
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
    await listPrompts($, loading.directory, '', loading.folders, files, errors)
    for (let i = 0; i < files.length && library === loading; i += READ_BATCH) {
      const results = await Promise.all(files.slice(i, i + READ_BATCH).map(entry => readPrompt($, loading.directory, entry)))
      for (const { prompt, error } of results) {
        if (prompt) loading.prompts.push(prompt)
        if (error) errors.push(error)
      }
    }
    loading.problem = errors.join('\n')
  } catch (error) {
    loading.problem = error.message
  }
  if (library !== loading) return false
  if (!loading.folders.includes(folder)) folder = ''
  $.ui.invalidate('ui.render')
  return true
}

function matchingPrompts() {
  const keyword = query.trim().toLowerCase()
  return library.prompts.filter(prompt => keyword ? prompt.search.includes(keyword) : prompt.folder === folder)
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
  if (!await loadLibrary($, configuredDirectory)) return {}
  const loaded = library
  const surfaces = await $.session.surfaces()
  if (library !== loaded) return {}
  const { prompts, problem, directory } = loaded
  if (!surfaces.includes('terminal') && !surfaces.includes('desktop')) {
    const names = (query ? matchingPrompts() : prompts).map(prompt => '- ' + prompt.name + ' (' + prompt.file + ')')
    library = emptyLibrary()
    return { text: [problem, 'Prompt 库：' + directory, ...names,
      '请在 Claude Code 终端或 Desktop 中使用 /prompts 打开面板并填入输入框。',
    ].filter(Boolean).join('\n') }
  }
  const pane = await $.ui.open({ id: PANE, title: 'Prompt Library', focus: true, closeOnEscape: true })
  if (!pane.isPlaced && library === loaded) library = emptyLibrary()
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
    const { Box, Text, Input, Code, Button } = $.ui.resolve(e)
    const { prompts, folders, directory, problem } = library
    const search = value => { query = value; $.ui.invalidate('ui.render') }
    const matches = matchingPrompts()
    const current = matches.find(prompt => prompt.file === selected) || matches[0]
    const childFolders = folders.filter(path => path &&
      path.split('/').slice(0, -1).join('/') === folder)

    return Box({ flexDirection: 'column', gap: 1, children: [
      Text({ bold: true, children: ['Prompt Library'] }),
      Text({ dimColor: true, children: [directory] }),
      Input({
        key: 'search', label: '搜索', placeholder: '名称、文件名或内容',
        value: query, autoFocus: true, submitLabel: '搜索',
        onInput: search, onSubmit: search,
      }),
      problem && Text({ color: 'yellow', children: [problem] }),
      notice && Text({ color: 'green', children: [notice] }),
      Text({ children: [query.trim() ? '搜索全部文件夹' : '当前文件夹：/' + folder] }),
      folder && Button({
        key: 'parent-folder', label: '返回上一级',
        onPress: () => {
          folder = folder.split('/').slice(0, -1).join('/')
          query = ''; selected = ''; notice = ''
          $.ui.invalidate('ui.render')
        },
      }),
      !query.trim() && Box({ flexDirection: 'column', children: childFolders.map(path => Button({
        key: 'folder:' + path, label: '[目录] ' + path.split('/').pop(), plain: true,
        onPress: () => {
          folder = path; selected = ''; notice = ''
          $.ui.invalidate('ui.render')
        },
      })) }),
      Text({ dimColor: true, children: ['匹配 ' + matches.length + ' / ' + prompts.length] }),
      matches.length > 0 ? Box({ flexDirection: 'column', children: matches.map(prompt => Button({
        key: 'prompt:' + prompt.file,
        label: (prompt.file === current.file ? '> ' : '  ') + prompt.name + ' · ' + prompt.file,
        plain: true,
        onPress: () => { selected = prompt.file; notice = ''; $.ui.invalidate('ui.render') },
      })) }) : Text({ children: [query.trim() ? '没有匹配的提示词。' : '当前文件夹暂无提示词，可进入子文件夹或放入非空 .md 文件后刷新。'] }),
      current && (current.frontmatter === null
        ? Text({ dimColor: true, children: ['文件未包含完整的开头 frontmatter。'] })
        : current.frontmatter.trim()
          ? Code({ source: current.frontmatter, language: 'yaml' })
          : Text({ dimColor: true, children: ['frontmatter 为空。'] })),
      current && Box({ gap: 1, children: [
        ...[['insert', '插入光标处'], ['append', '追加到末尾'], ['replace', '替换输入内容']].map(([mode, label]) =>
          Button({ key: mode, onPress: () => fillText($, current.text, '已填入：' + current.name, mode), children: [label] })),
        Button({ key: 'path', onPress: () => fillText($, pathOf(directory, current.file), '已插入路径：' + current.file, 'insert'), children: ['插入文件路径'] }),
      ] }),
      Box({ gap: 1, children: [
        Button({ key: 'refresh', onPress: () => loadLibrary($, configuredDirectory), children: ['刷新'] }),
        Button({ key: 'close', onPress: () => $.ui.close({ id: PANE }), children: ['关闭'] }),
      ] }),
      Text({ dimColor: true, children: ['点击目录或提示词选择。填入后面板保持打开；Esc 关闭面板并返回输入框。Tab 切换控件。'] }),
    ] })
  })
}
