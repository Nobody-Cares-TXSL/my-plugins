import { expect, test } from 'claude-code/testing'
const props = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 8,
  bodyColumns: 100,
  scroll: { offset: 0, bodyRows: 8 },
  view: {},
}
const row = (plugin: string) => ({
  plugin, tree: { type: 'Box' as const, props: {}, children: [] },
})

test('合并分段并保留按钮所属的插件', {
  plugins: [{
    name: 'prompt-optimize',
    register(on) {
      on('ui.render', { plugin: 'prompt-optimize', component: 'powerlineSegments' }, ($, e) => {
        const { Box, Button } = $.ui.resolve(e)
        return Box({ children: [Box({ backgroundColor: '#f38ba8', children: [
          Button({ key: 'optimize', label: '优化', onPress: () => $.ui.toast('prompt-optimize') }),
        ] })] })
      })
    },
  }, {
    name: 'file-diff',
    register(on) {
      on('ui.render', { plugin: 'file-diff', component: 'powerlineSegments' }, ($, e) => {
        const { Box, Button } = $.ui.resolve(e)
        return Box({ children: [Box({ backgroundColor: '#c7acec', children: [
          Button({ key: 'diff', label: '差异', onPress: () => $.ui.toast('file-diff') }),
        ] })] })
      })
    },
  }],
}, async ($, on) => {
  const forwarded: string[][] = []
  const toasts: string[] = []
  on('ui.render', { component: 'AbovePromptList' }, ($, e) => {
    forwarded.push(e.props.rows.map(row => row.plugin))
    return $.ui.resolve(e).Text({ children: ['已有内容'] })
  })
  on('ui.toast', (_$, e) => { toasts.push(e.text); return { value: undefined } })
  const rows = ['prompt-optimize', 'development-flow', 'file-diff', 'elsewhere'].map(row)
  const target = { plugin: 'prompt-band', surface: 'terminal', component: 'AbovePromptList' } as const
  const wide = await $.ui.mount({ ...target, props: { ...props, rows } })
  expect(await wide.find({ key: 'optimize' })).toBeDefined()
  expect(await wide.find({ key: 'diff' })).toBeDefined()
  expect(await wide.find({ text: '已有内容' })).toBeDefined()
  const drawing = JSON.stringify(await wide.drawn())
  expect(drawing).toContain('"color":"#f38ba8","backgroundColor":"#c7acec"')
  await wide.press({ plugin: 'file-diff', key: 'diff' })
  expect(toasts).toContain('file-diff')
  await wide.unmount()

  const mid = await $.ui.mount({ ...target, props: { ...props, rows, bodyColumns: 55 } })
  await mid.unmount()
  const narrow = await $.ui.mount({ ...target, props: { ...props, rows, bodyColumns: 40 } })
  await narrow.unmount()
  expect(forwarded).toContainEqual(['development-flow', 'elsewhere'])
  expect(forwarded).toContainEqual(['development-flow', 'file-diff', 'elsewhere'])
  expect(forwarded).toContainEqual(['prompt-optimize', 'development-flow', 'file-diff', 'elsewhere'])
})

test('没有提供分段的插件继续使用独立行', async ($, on) => {
  const rows = [row('development-flow')]
  let forwarded: string[] = []
  on('ui.render', { component: 'AbovePromptList' }, ($, e) => {
    forwarded = e.props.rows.map(row => row.plugin)
    return $.ui.resolve(e).Text({ children: ['独立工具'] })
  })
  const ui = await $.ui.mount({ plugin: 'prompt-band', surface: 'terminal', component: 'AbovePromptList',
    props: { ...props, rows } })
  expect(forwarded).toEqual(['development-flow'])
  expect(await ui.find({ text: '独立工具' })).toBeDefined()
  await ui.unmount()
})
