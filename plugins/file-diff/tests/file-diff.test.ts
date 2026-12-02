import { expect, test } from 'claude-code/testing'
import { codeWindow, parseDiff, parseStatus } from '../hooks/diff.js'

test('双栏对齐变更行，横向窗口能到达长行末尾', () => {
  const body = 'a'.repeat(900)
  const patch = '@@ -9,2 +9,3 @@\n-' + body + '旧尾\n+' + body + '新尾\n+extra\n same\n'
  const { split, inline, width, digits } = parseDiff(patch)
  expect(digits).toBe(2)
  expect(width).toBe(904)
  expect(split[1][0]).toMatchObject({ number: 9, mark: '-' })
  expect(split[1][1]).toMatchObject({ number: 9, mark: '+' })
  expect(split[2][0]).toBeUndefined()
  expect(split[3][1]).toMatchObject({ number: 11, mark: ' ' })
  expect(inline[2][1]).toMatchObject({ number: 9, mark: '+' })
  const end = codeWindow(split[1][1], width - 20, 20, 512)
  expect(end.source.endsWith('新尾')).toBe(true)
  expect(-end.left + 20).toBe(end.width)
})

test('Git 状态保留第 5 个未暂存文件、新文件和同时处于两个分组的文件', () => {
  const files = parseStatus([
    ' M one.js', ' M two.js', ' M three.js', ' M four.js', 'MM five.js',
    'R  renamed.js', 'old.js', '?? new file.js', '',
  ].join('\0'))
  expect(files.filter(file => file.unstaged).map(file => file.path)).toEqual([
    'one.js', 'two.js', 'three.js', 'four.js', 'five.js',
  ])
  expect(files.filter(file => file.staged).map(file => file.path)).toEqual(['five.js', 'renamed.js'])
  expect(files.find(file => file.isUntracked)?.path).toBe('new file.js')
  expect(files.find(file => file.renamedFrom)?.renamedFrom).toBe('old.js')
})
