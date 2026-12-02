import { expect, test } from 'claude-code/testing'
import { richMarkdown } from '../hooks/content'

const viewport = { columns: 110, rows: 35, isFullscreen: true }

test('失败工具默认打开，可关闭并重新查看输入与错误', async $ => {
  const ui = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'ToolUse', requestId: 'read-failed', viewport,
    props: {
      tool: 'Read', tool_use_id: 'read-failed', input: { file_path: 'requested.txt' },
      output: '<tool_use_error>Missing test fixture</tool_use_error>',
      isErrored: true, isInterrupted: false, isRunning: false,
    },
  })
  const drawn = async () => JSON.stringify(await ui.drawn())
  expect(await drawn()).toContain('path: requested.txt')
  expect(await drawn()).toContain('Missing test fixture')
  await ui.press({ key: 'tool-details' })
  expect(await drawn()).not.toContain('Missing test fixture')
  await ui.press({ key: 'tool-details' })
  expect(await drawn()).toContain('Missing test fixture')
  await ui.unmount()
})

test('代码折叠后可展开，复制始终拿到原文', async ($, on) => {
  const text = Array.from({ length: 29 }, (_, i) => `const row_${i + 1} = true;`).join('\n')
  let copied = ''
  on('ui.copy', (_$, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  const ui = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'CodeBlock', requestId: 'code-example', viewport,
    props: { source: text, isClosed: true, language: 'javascript' },
  })
  const drawn = async () => JSON.stringify(await ui.drawn())
  expect(await drawn()).toContain('"startLine":1')
  expect(await drawn()).not.toContain('row_29')
  await ui.press({ key: 'code-fold' })
  expect(await drawn()).toContain('row_29')
  await ui.press({ key: 'code-copy' })
  expect(copied).toBe(text)
  await ui.unmount()
})

test('显示公式和表格，同时保留 Markdown 链接与代码原文', () => {
  const text = 'See [guide](https://example.com)\n\n| name | value |\n| --- | ---: |\n| items | 2 |\n\n$$\\frac{1}{2}$$\n\n```js\nconst raw = "$x$"\n```'
  const output = richMarkdown(text)
  expect(output).toContain('See [guide](https://example.com)')
  expect(output).toContain('cc-power-table\n| name | value |')
  expect(output).toContain('cc-power-math\n\\frac{1}{2}')
  expect(output).toContain('```js\nconst raw = "$x$"\n```')

  const code = '````md\n~~~\n$x^2$\n```\n$y^2$\n````'
  const afterCode = richMarkdown(code + '\n\n$x^2$')
  expect(afterCode.startsWith(code)).toBe(true)
  expect(afterCode.slice(code.length).trim()).toBe('x²')
})
