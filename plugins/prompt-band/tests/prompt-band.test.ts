import { expect, test } from 'claude-code/testing'

test('Powerline 只显示已贡献的内容', async ($, on) => {
  on('ui.render', ($, e) => $.ui.resolve(e).Text({ children: ['已有内容'] }))

  const target = {
    plugin: 'prompt-band',
    surface: 'terminal',
    component: 'AbovePrompt',
  } as const
  const props = {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: true,
    maxRows: 8,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 8 },
    view: {},
  }
  const wide = await $.ui.mount({ ...target, props })
  expect(await wide.find({ text: '已有内容' })).toBeDefined()
  expect(await wide.find({ text: '运行中' })).toBeUndefined()
  await wide.unmount()
})

test('合并已有控件时才隐藏对应旧行', async ($, on) => {
  const forwarded: string[][] = []
  on('ui.render', { component: 'AbovePromptList' }, ($, e) => {
    forwarded.push(e.props.rows.map(row => row.plugin))
    return $.ui.resolve(e).Text({ children: ['Powerline'] })
  })
  const box = (key?: string) => ({ type: 'Box' as const, props: key ? { key } : {}, children: [] })
  const target = { plugin: 'prompt-band', surface: 'terminal', component: 'AbovePromptList' } as const
  const props = {
    rows: [
      { plugin: 'prompt-band', tree: { ...box(), children: [box('powerline-prompt-optimize')] } },
      { plugin: 'prompt-optimize', tree: box() },
      { plugin: 'development-flow', tree: box() },
    ],
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 8,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 8 },
    view: {},
  }
  const wide = await $.ui.mount({ ...target, props })
  await wide.unmount()
  const narrow = await $.ui.mount({ ...target, props: { ...props, bodyColumns: 40 } })
  await narrow.unmount()
  expect(forwarded).toEqual([
    ['prompt-band', 'development-flow'],
    ['prompt-band', 'prompt-optimize', 'development-flow'],
  ])
})
