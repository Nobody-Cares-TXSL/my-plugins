// html-link：会话记录里的 .html / .htm 路径变成可点链接，点击用系统浏览器打开。
// .md 的点击显示交给 mdview，本模块只认 html，且只在自己的行里追加，不替换正文。

const MAX_LINKS = 20
const MAX_CWD_ENTRIES = 512
const MAX_STAT_ENTRIES = 1024
const FILE_CACHE_TTL_MS = 30_000
const MISSING_CACHE_TTL_MS = 1_000

// requestId → 首次绘制时的 cwd；有界 LRU，避免长会话无限累积。
const cwdOf = new Map()
// abs path → { kind, checkedAt }；正/负结果均短期缓存，减少流式重绘 IO。
const statCache = new Map()
let homeDirectory
let browserCache

function readLru(map, key) {
  if (!map.has(key)) return undefined
  const value = map.get(key)
  map.delete(key)
  map.set(key, value)
  return value
}

function writeLru(map, key, value, limit) {
  map.delete(key)
  map.set(key, value)
  if (map.size > limit) map.delete(map.keys().next().value)
}

function clearCaches() {
  cwdOf.clear()
  statCache.clear()
  homeDirectory = undefined
  browserCache = undefined
}

async function isHtmlFile($, abs) {
  const now = Date.now()
  const cached = readLru(statCache, abs)
  if (cached) {
    const ttl = cached.kind === 'file' ? FILE_CACHE_TTL_MS : MISSING_CACHE_TTL_MS
    if (now - cached.checkedAt < ttl) return cached.kind === 'file'
  }

  const stat = await $.fs.stat(abs).catch(() => null)
  const kind = stat?.kind === 'file' ? 'file' : 'missing'
  writeLru(statCache, abs, { kind, checkedAt: Date.now() }, MAX_STAT_ENTRIES)
  return kind === 'file'
}

// ---- 以下为路径解析与文本链接化的纯函数：无副作用，不碰 $ ----

const HTML = /\.html?$/i
// 门禁用：只看「这段文本里可能提到 html 路径」，不锚定结尾
const MAYBE_HTML = /\.html?\b/i

// 行内代码、markdown 链接/图片、URL、或裸的 .html 路径（含中文紧邻、:line 后缀）。
// URL 单独成一个捕获组：裸写的 file:// 是绝对路径，比相对路径可靠得多，不能当普通 URL 丢掉。
const TOKEN =
  /(`+)([^`\n]+?)\1|(!?)\[([^\]\n]*)\]\(<?([^)\s>]+)>?\)|\b((?:https?|file):\/\/[^\s<>)\]]+)|(?<![\w/.~@+-])((?:~|\.{1,2})?\/?(?:[\p{L}\p{N}_.@+-]+\/)*[\p{L}\p{N}_.@+-]+\.html?(?::\d+(?::\d+)?)?)(?![\w/])/giu

const FENCE = /^\s{0,3}(`{3,}|~{3,})/

const baseName = (p) => p.slice(p.lastIndexOf('/') + 1)
const escapeMarkdownLabel = (value) => value.replace(/\\/g, '\\\\').replace(/\]/g, '\\]')

// 折叠绝对路径里的 . 与 ..
const normalize = (p) => {
  const out = []
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..') out.pop()
    else out.push(s)
  }
  return '/' + out.join('/')
}

// 一处引用指向哪里：文件，以及文件内的锚点（'' 表示顶部）
const resolveRef = (raw, base, home) => {
  let p = raw.trim().replace(/^["'`]|["'`]$/g, '')
  if (/^file:\/\//i.test(p)) {
    try {
      p = decodeURIComponent(p.slice(7))
    } catch {
      return null
    }
  }
  let frag = ''
  const hash = p.indexOf('#')
  if (hash >= 0) {
    frag = p.slice(hash + 1)
    p = p.slice(0, hash)
  }
  const line = /:(\d+)(?:[:-]\d+)?$/.exec(p)
  if (line) {
    p = p.slice(0, line.index)
    frag ||= 'L' + line[1]
  }
  if (!p) return null
  // 非本地 html、带协议（http://…）、跨行，都不算
  if (!HTML.test(p) || /^[a-z][\w+.-]*:/i.test(p) || p.includes('\n')) return null
  // 文件名不能为空或只有扩展名（切分中文时可能剩 ".html"）
  const name = baseName(p)
  if (name === '' || /^\.html?$/i.test(name)) return null
  if (p === '~' || p.startsWith('~/')) p = home + p.slice(1)
  else if (!p.startsWith('/')) p = base + '/' + p
  return { abs: normalize(p), frag }
}

const hrefOf = (ref) =>
  'file://' +
  encodeURI(ref.abs).replace(/[#?()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()) +
  (ref.frag ? '#' + encodeURIComponent(ref.frag) : '')

const refOf = (href) => {
  if (!/^file:\/\//i.test(href)) return null
  const hash = href.indexOf('#')
  try {
    return {
      abs: decodeURIComponent(href.slice(7, hash < 0 ? undefined : hash)),
      frag: hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1)),
    }
  } catch {
    return null
  }
}

function bareRef(bare, base, home) {
  // 中文紧贴路径时，先试非 ASCII 到路径字符的转折处，再试整段。
  if (!/^[\w/.-]/.test(bare)) {
    for (const boundary of bare.matchAll(/[^\x00-\x7f](?=[\w/.-])/g)) {
      const ref = resolveRef(bare.slice(boundary.index + 1), base, home)
      if (ref) return ref
    }
  }
  return resolveRef(bare, base, home)
}

function collectPaths(text, base, home) {
  let fence
  const paths = new Set()
  for (const line of text.split('\n')) {
    const marker = FENCE.exec(line)?.[1]
    if (fence || marker) {
      if (!fence) fence = marker
      else if (marker?.[0] === fence[0] && marker.length >= fence.length) fence = undefined
      continue
    }
    for (const [, , code, image, , target, url, bare] of line.matchAll(TOKEN)) {
      const raw = code ?? (image ? undefined : target) ?? url
      const ref = bare === undefined ? (raw && resolveRef(raw, base, home)) : bareRef(bare, base, home)
      if (ref) paths.add(ref.abs)
      if (paths.size === MAX_LINKS) return [...paths]
    }
  }
  return [...paths]
}

async function messageCwd($, requestId) {
  if (requestId == null) return $.session.cwd()
  const cached = readLru(cwdOf, requestId)
  if (cached !== undefined) return cached
  const cwd = await $.session.cwd()
  writeLru(cwdOf, requestId, cwd, MAX_CWD_ENTRIES)
  return cwd
}

async function homeOf($) {
  return homeDirectory ??= (await $.env.get('HOME')) ?? ''
}

// ---- hook 注册 ----

export function register(on) {
  // /clear、/resume、/branch 等会话切换触发 session.end；及时释放旧会话缓存。
  on('session.end', async ($, e, next) => {
    clearCaches()
    return next(e)
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    // 点击只在 fullscreen 终端里到达插件；其它情况保持引擎的绘制
    if (e.surface !== 'terminal' || !e.viewport?.isFullscreen) return next(e)
    const text = e.props.text
    if (!text || !MAYBE_HTML.test(text)) return next(e)

    const [base, home] = await Promise.all([messageCwd($, e.requestId), homeOf($)])
    const paths = collectPaths(text, base, home)
    const checked = await Promise.all(paths.map(async abs => await isHtmlFile($, abs) ? abs : null))
    const live = checked.filter(Boolean)
    if (!live.length) return next(e)

    // 同名文件显示相对 cwd 的路径；cwd 之外显示绝对路径。
    const nameCounts = new Map()
    for (const abs of live) {
      const name = baseName(abs)
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
    }
    const prefix = base.endsWith('/') ? base : base + '/'
    const labels = live.map(abs => {
      const name = baseName(abs)
      if (nameCounts.get(name) === 1) return name
      return abs.startsWith(prefix) ? abs.slice(prefix.length) : abs
    })
    const hrefs = live.map(abs => hrefOf({ abs, frag: '' }))

    // 先拿下一层（引擎 + mdview）的结果，再在其下追加一行
    const rest = await next(e)
    const { Box, Markdown } = $.ui.resolve(e)
    return Box({
      flexDirection: 'column',
      children: [
        rest,
        Box({
          paddingLeft: 2,
          children: [
            Markdown({
              key: 'html-open',
              dimColor: true,
              text: '⎿  ' + labels.map((label, i) => `[${escapeMarkdownLabel(label)} ↗](${hrefs[i]})`).join(' · '),
              pressableLinks: hrefs,
              onLinkPress: (link) => void openHtml($, link.href),
            }),
          ],
        }),
      ],
    })
  })
}

// 交给默认网页浏览器打开；不经 shell 拼接，直接传参数数组。

// desktop 文件内容 → 可 exec 的 argv：取首条 Exec=，去掉 %U/%f 字段码与 env/变量赋值前缀。
// 不处理 Exec 里的引号（发行版桌面文件极少用），解析不出来就放弃这条路、回退 xdg-open。
function desktopExec(text) {
  const line = /^Exec=(.+)$/m.exec(text)?.[1]
  if (!line) return null
  const argv = line
    .trim()
    .split(/\s+/)
    .filter((t) => !/^%[a-zA-Z]$/.test(t) && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(t))
  if (argv[0] === 'env') argv.shift()
  return argv.length > 0 ? argv : null
}

// 系统「默认网页浏览器」的 argv。查的是 http(s) 归属（default-web-browser），
// 不是 text/html 的文件关联——后者会被桌面的「打开方式→设为默认」改掉
// （2026-10-28 就曾被 ZCode 抢走，点击 .html 进了编辑器），前者没人会去动。
async function webBrowserArgv($) {
  const [home, run] = await Promise.all([
    homeOf($),
    $.process.run(['xdg-settings', 'get', 'default-web-browser'], { timeoutMs: 3_000 }).catch(() => null),
  ])
  if (!run || run.exitCode !== 0) return null
  const desktop = String(run.stdout ?? '').trim()
  if (!/^[A-Za-z0-9._+@-]+\.desktop$/.test(desktop)) return null
  const dirs = [
    ...(home ? [`${home}/.local/share/applications`] : []),
    '/usr/share/applications',
    '/usr/local/share/applications',
    '/var/lib/flatpak/exports/share/applications',
  ]
  const entries = await Promise.all(dirs.map(dir => $.fs.read(`${dir}/${desktop}`).catch(() => null)))
  return entries.map(text => typeof text === 'string' ? desktopExec(text) : null).find(Boolean) ?? null
}

async function defaultBrowser($) {
  if (browserCache && Date.now() < browserCache.until) return browserCache.argv
  const argv = await webBrowserArgv($)
  browserCache = { argv, until: Date.now() + FILE_CACHE_TTL_MS }
  return argv
}

async function openHtml($, href) {
  const ref = refOf(href)
  if (!ref) return
  const st = await $.fs.stat(ref.abs).catch(() => null)
  if (st?.kind !== 'file') {
    $.ui.toast(`html-link: 文件不存在 ${ref.abs}`)
    return
  }
  const windows = (await $.env.get('OS')) === 'Windows_NT'
  const browser = windows ? null : await defaultBrowser($)
  const tries =
    windows
      ? [['cmd', '/c', 'start', '', ref.abs]]
      : [
          // 首选浏览器直开（file:// URL，不经 mime 默认）；查不到浏览器才回退 xdg-open/open
          ...(browser ? [[...browser, hrefOf({ abs: ref.abs, frag: '' })]] : []),
          ['xdg-open', ref.abs],
          ['open', ref.abs],
        ]
  // 首选命中即返回；回退候选各 5 秒超时。Linux 上 /usr/bin/open 常是 xdg-open 的
  // 符号链接，最后两次尝试只是兜底瞬时故障，正常路径不会走到。
  for (const argv of tries) {
    const run = await $.process.run(argv, { timeoutMs: 5_000 }).catch(() => null)
    if (run && run.exitCode === 0) {
      $.ui.toast(`html-link: 已在浏览器打开 ${baseName(ref.abs)}`)
      return
    }
  }
  $.ui.toast(`html-link: 无法打开浏览器，文件在 ${ref.abs}`)
}
