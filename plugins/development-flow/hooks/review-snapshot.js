const MAX_PATHS = 100

function git($, cwd, args) {
  return $.process.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd, env: { LC_ALL: 'C' }, timeoutMs: 3000,
  })
}

export async function snapshot($, root) {
  if (!root) {
    const result = await git($, await $.session.cwd(), ['rev-parse', '--show-toplevel'])
    if (result.exitCode || result.isStdoutTruncated) throw new Error('当前工作区无法定位 Git 根目录')
    root = result.stdout.replace(/\r?\n$/, '')
  }
  const status = await git($, root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames'])
  if (status.exitCode || status.isStdoutTruncated) throw new Error('无法读取完整 Git 状态')
  const entries = status.stdout.split('\0').filter(Boolean)
  const head = entries.filter(entry => entry.startsWith('# branch.oid ') || entry.startsWith('# branch.head ')).join('\0')
  const paths = new Map()
  const dirty = entries.filter(entry => !entry.startsWith('# '))
  // shortcut: 大型脏工作树或子模块改动改走手动审查，避免长时或误归因的快照。
  if (dirty.length > MAX_PATHS) throw new Error(`工作区变化超过 ${MAX_PATHS} 个路径，无法自动确定审查范围`)
  const regular = []
  const others = []
  for (const entry of dirty) {
    const fields = entry.startsWith('? ')
      ? ['', entry.slice(2)]
      : entry.match(/^((?:[^ ]+ ){8})([\s\S]+)$/)?.slice(1)
    if (!fields || (!entry.startsWith('? ') && !entry.startsWith('1 '))) throw new Error('Git 状态包含未合并条目')
    const [prefix, path] = fields
    const [, , submodule, , , mode] = prefix.split(' ')
    if (submodule?.startsWith('S') || path.endsWith('/')) throw new Error('Git 状态包含子模块或嵌套仓库')
    if (mode === '000000') paths.set(path, prefix)
    else if (mode === '100644' || mode === '100755') regular.push({ path, prefix, mode })
    else others.push({ path, prefix })
  }
  if (regular.length) {
    const result = await git($, root, ['hash-object', '--no-filters', '--', ...regular.map(({ path }) => `./${path}`)])
    const hashes = result.stdout.trimEnd().split('\n')
    if (result.exitCode || result.isStdoutTruncated || hashes.length !== regular.length
      || hashes.some(hash => !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash))) {
      throw new Error('无法批量计算 Git 路径的工作树指纹')
    }
    for (const [index, { path, prefix, mode }] of regular.entries()) {
      paths.set(path, `${prefix}${mode}:${hashes[index]}`)
    }
  }
  // 无已知模式的路径和符号链接仍由 Git 判定类型，避免把链接目标当成内容。
  for (let i = 0; i < others.length; i += 8) {
    const batch = await Promise.all(others.slice(i, i + 8).map(async ({ path, prefix }) => {
      const file = await git($, root, ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '--full-index', '--', '/dev/null', `./${path}`])
      const mode = file.stdout.match(/^new file mode (\d+)$/m)?.[1]
      const hash = file.stdout.match(/^index 0+\.\.([a-f0-9]+)$/m)?.[1]
      if (file.exitCode !== 1 || file.stderr || !mode || !hash) throw new Error('无法计算某个 Git 路径的工作树指纹')
      return [path, `${prefix}${mode}:${hash}`]
    }))
    for (const [path, fingerprint] of batch) paths.set(path, fingerprint)
  }
  return { root, head, paths }
}

export function changedPaths(before, after) {
  if (before.head !== after.head) throw new Error('任务期间 Git HEAD 或分支发生变化')
  return [...new Set([...before.paths.keys(), ...after.paths.keys()])]
    .filter(path => before.paths.get(path) !== after.paths.get(path))
    .sort()
}
