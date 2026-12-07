import { expect, test } from 'claude-code/testing'
import { richMarkdown } from '../hooks/content'

const viewport = { columns: 110, rows: 35, isFullscreen: true }

test('工具命令默认完整显示，并保留长行和缩进', async ($, on) => {
  const command = ['echo ' + 'x'.repeat(140), ...Array(85).fill('  echo ' + 'x'.repeat(140)), '  echo last-line'].join('\n')
  on('ui.render', { component: 'ToolUse' }, ($, e) =>
    $.ui.resolve(e).Text({ children: ['原生后台任务'] }))
  for (const tool of ['Bash', 'PowerShell']) {
    const ui = await $.ui.mount({
      plugin: 'cc-power', surface: 'terminal', component: 'ToolUse', requestId: tool,
      viewport: { ...viewport, columns: 45 },
      props: {
        tool, tool_use_id: tool, input: { command, description: 'Fixture description' },
        output: { stdout: '', stderr: '' }, isErrored: false, isInterrupted: false, isRunning: false,
      },
    })
    const rendered = () => ui.drawn().then(JSON.stringify)
    const initial = await rendered()
    expect(initial).toContain(JSON.stringify(command))
    expect(initial).toContain(`"language":"${tool.toLowerCase()}"`)
    expect(initial).toContain('"wrap":"wrap"')
    expect(initial).not.toContain('Fixture description')
    expect(initial).not.toContain('── 输出')
    await ui.press({ key: 'tool-details' })
    const expanded = await rendered()
    expect(expanded).toContain('Fixture description')
    expect(expanded).not.toContain('command:')
    await ui.unmount()
  }
  const background = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'ToolUse', requestId: 'background', viewport,
    props: {
      tool: 'Bash', tool_use_id: 'background', input: { command },
      output: { backgroundTaskId: 'fixture' }, isErrored: false, isInterrupted: false, isRunning: false,
    },
  })
  const backgroundRow = JSON.stringify(await background.drawn())
  expect(backgroundRow).toContain('原生后台任务')
  expect(backgroundRow).toContain(JSON.stringify(command))
  await background.unmount()
})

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

test('超过终端绘制上限的 Shell 命令仍可复制完整原文', async ($, on) => {
  const command = 'echo first\r\n' + 'x'.repeat(100_000) + '\r\necho last'
  let copied = ''
  on('ui.copy', (_, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  const ui = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'ToolUse', requestId: 'oversized-command', viewport,
    props: { tool: 'Bash', tool_use_id: 'oversized-command', input: { command }, isErrored: false, isInterrupted: false, isRunning: true },
  })
  const rendered = JSON.stringify(await ui.drawn())
  expect(rendered).toContain('echo first')
  expect(rendered).not.toContain('echo last')
  await ui.press({ key: 'shell-command-copy' })
  expect(copied).toBe(command)
  await ui.unmount()
})

test('长 Shell 输出折叠和展开后，复制仍保留原始输出', async ($, on) => {
  const stdout = ['first', ...Array(20).fill('middle'), 'last'].join('\n')
  const stderr = '\u001b[31mstandard error\u001b[0m'
  let copied = ''
  on('ui.copy', (_, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  const ui = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'ToolUse', requestId: 'shell-output', viewport,
    props: { tool: 'Bash', tool_use_id: 'shell-output', input: { command: 'printf fixture' }, output: { stdout, stderr },
      isErrored: false, isInterrupted: false, isRunning: false },
  })
  expect(JSON.stringify(await ui.drawn())).toContain('… 10 lines …')
  await ui.press({ key: 'shell-fold' })
  expect(JSON.stringify(await ui.drawn())).not.toContain('… 10 lines …')
  await ui.press({ key: 'shell-copy' })
  expect(copied).toBe(stdout + '\n' + stderr)
  await ui.unmount()
})

test('Web 和 MCP 工具的调用参数和结果分区显示', async $ => {
  const tools = [
    { name: 'WebSearch', output: { results: ['Fixture result'] } },
    { name: 'WebFetch', output: { result: 'Fixture result' } },
    { name: 'mcp__fixture__query', output: [{ type: 'text', text: 'Fixture result' }] },
  ]
  for (const { name, output } of tools) {
    const ui = await $.ui.mount({
      plugin: 'cc-power', surface: 'terminal', component: 'ToolUse', requestId: name, viewport,
      props: {
        tool: name, tool_use_id: name, input: { query: 'Fixture query' }, output,
        isErrored: false, isInterrupted: false, isRunning: false, isExpanded: true,
      },
    })
    expect(JSON.stringify(await ui.drawn())).toMatch(/── 参数.*Fixture query.*── 结果.*Fixture result/)
    await ui.unmount()
  }
})

test('MCP 的 command 只按普通参数处理', async $ => {
  const ui = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'ToolUse', requestId: 'mcp-command', viewport,
    props: {
      tool: 'mcp__fixture__run', tool_use_id: 'mcp-command', input: { cwd: '/fixture', command: 'echo fixture' },
      output: [{ type: 'text', text: 'Fixture result' }],
      isErrored: false, isInterrupted: false, isRunning: false,
    },
  })
  const collapsed = JSON.stringify(await ui.drawn())
  expect(collapsed).toContain('fixture:run  /fixture')
  expect(collapsed).not.toContain('echo fixture')
  await ui.press({ key: 'tool-details' })
  expect(JSON.stringify(await ui.drawn())).toMatch(/── 参数.*command: echo fixture.*── 结果.*Fixture result/)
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

test('Markdown 表格单元格渲染公式，复制仍使用原 Markdown', async ($, on) => {
  const source = '| 公式 | 文本 |\n| --- | --- |\n| $x^2$ | `$x^2$` |\n| \\(\\sqrt{x}\\) | $$\\frac{1}{2}$$ |'
  let copied = ''
  on('ui.copy', (_, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  const ui = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'CodeBlock', requestId: 'table-math', viewport,
    props: { source, isClosed: true, language: 'cc-power-table' },
  })
  const rendered = JSON.stringify(await ui.drawn())
  for (const value of ['x²', '√x', '½', '$x^2$']) expect(rendered).toContain(value)
  await ui.press({ key: 'code-copy' })
  expect(copied).toBe(source)
  await ui.unmount()
})

test('窄表格可展开，斜杠命令键值表显示标题并可复制', async ($, on) => {
  let copied = ''
  on('ui.copy', (_, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  const source = ['| A | B |', '| --- | --- |', ...Array(14).fill('| x | y |'), '| p | q |'].join('\n')
  const table = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'CodeBlock', requestId: 'narrow-table', viewport,
    props: { source, isClosed: true, language: 'cc-power-table' },
  })
  expect(JSON.stringify(await table.drawn())).toMatch(/└.*┘.*复制.*▾ 1 more/)
  await table.press({ key: 'code-fold' })
  expect(JSON.stringify(await table.drawn())).toMatch(/ p .* q /)
  await table.unmount()

  const command = '/status'
  const output = await $.ui.mount({
    plugin: 'cc-power', surface: 'terminal', component: 'CommandOutput', requestId: 'command-pairs', viewport,
    props: { text: '/status: Mode: local   run\nState: ready', command, args: '', isErrored: false },
  })
  expect(JSON.stringify(await output.drawn())).toMatch(/"bold":true.*\/status.*───.*Mode.*local.*State.*ready/)
  await output.press({ key: 'command-0-copy' })
  expect(copied).toMatch(/^┌─+┬─+┐\n│ \/status [^\n]+\n├─+┼─+┤\n│ Mode +│ local {3}run │\n│ State [^\n]+\n└─+┴─+┘$/)
  await output.unmount()
})
