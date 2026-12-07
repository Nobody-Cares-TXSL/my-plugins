import { expect, test } from 'claude-code/testing'
import { codeWindow, parseDiff, parseStatus } from '../hooks/diff.js'

test('行内差异保留增删顺序，横向窗口能到达长行末尾', () => {
  const body = 'a'.repeat(900)
  const patch = '@@ -9,2 +9,3 @@\n-' + body + '旧尾\n+' + body + '新尾\n+extra\n same\n'
  const { rows, width, digits } = parseDiff(patch)
  expect(digits).toBe(2)
  expect(width).toBe(904)
  expect(rows[1]).toMatchObject({ oldNumber: 9, newNumber: null, mark: '-' })
  expect(rows[2]).toMatchObject({ oldNumber: null, newNumber: 9, mark: '+' })
  expect(rows[3]).toMatchObject({ oldNumber: null, newNumber: 10, mark: '+' })
  expect(rows[4]).toMatchObject({ oldNumber: 10, newNumber: 11, mark: ' ' })
  expect(codeWindow(rows[2], width - 20, 20)).toBe('a'.repeat(16) + '新尾')
  expect(codeWindow(rows[2], width - 3, 3)).toBe(' 尾')
  const [, unicode] = parseDiff('@@ -0,0 +1 @@\n+' + '界'.repeat(70) + 'e\u0301👩‍💻Z').rows
  expect(codeWindow(unicode, 139, 5)).toBe(' e\u0301👩‍💻Z')
  const [, simple] = parseDiff('@@ -0,0 +1 @@\n+a' + '界'.repeat(70) + '　ＡZ').rows
  expect(simple.columns).toBe(146)
  expect(codeWindow(simple, 140, 6)).toBe(' 　ＡZ')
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
