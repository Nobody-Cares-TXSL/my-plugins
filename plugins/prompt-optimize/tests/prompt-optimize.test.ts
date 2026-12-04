import { expect, test } from 'claude-code/testing'

const BAND = {
  hasSurvey: false,
  isWorking: false,
  maxRows: 8,
  bodyColumns: 100,
  scroll: { offset: 0, bodyRows: 8 },
  view: {},
}
const answerWith = (text: string) => ({
  value: {
    isAnswered: true as const,
    text,
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  },
})
const rewrite = (text: string) => 'REWRITE\n' + text
const sessionModel = () => ({ value: 'claude-test' })

function draftStubs(on: any, initial: string) {
  let draft = initial
  let fills = 0
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_$: unknown, e: { text: string }) => {
    draft = e.text
    fills++
    return { isFilled: true, text: draft, cursor: draft.length }
  })
  return {
    get text() { return draft },
    get fills() { return fills },
    change(text: string) { draft = text },
  }
}
const mount = ($: any, on: any, surface: 'terminal' | 'desktop' = 'terminal') => {
  on('ui.render', ($: any, e: any) => $.ui.resolve(e).Text({ children: ['base'] }))
  return $.ui.mount({ plugin: 'prompt-optimize', surface, component: 'AbovePrompt', props: BAND })
}

test('两个优化按钮可见，未点击不调用模型', async ($, on) => {
  let calls = 0
  on('model.complete', () => { calls++; return answerWith('IMPROVE_SKIP') })
  const ui = await mount($, on)
  expect(await ui.find({ key: 'optimize-low' })).toBeUndefined()
  expect(await ui.find({ key: 'optimize-medium' })).toBeUndefined()
  expect(await ui.find({ key: 'optimize-ui' })).toBeDefined()
  expect(await ui.find({ key: 'optimize-high' })).toBeDefined()
  expect(calls).toBe(0)
  await ui.unmount()
})

test('Powerline 控件仍可优化和还原，并通过通知反馈草稿变动', {
  plugins: [{
    name: 'prompt-band',
    register(on) {
      on('ui.render', { component: 'AbovePrompt' }, $ =>
        $.ui.render({ plugin: 'prompt-optimize', component: 'powerlineSegments', props: {} }))
    },
  }],
}, async ($, on) => {
  const draft = draftStubs(on, '先解释现有页面的数据加载流程，并指出相关入口。')
  const optimized = '从页面入口追踪数据加载流程，列出请求触发点、状态更新和相关源码位置。'
  const toasts: string[] = []
  on('ui.toast', (_$, e) => { toasts.push(e.text); return { value: undefined } })
  on('prompt.change', (_$, e) => ({ text: e.text }))
  on('session.model', sessionModel)
  on('model.complete', (_$, e) => {
    expect(e.effort).toBe('high')
    return answerWith(rewrite(optimized))
  })
  const ui = await $.ui.mount({ plugin: 'prompt-band', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  const drawing = JSON.stringify(await ui.drawn())
  expect(drawing).toContain('提示词优化')
  expect(drawing).toContain('UI 优化')
  expect(drawing).not.toContain('powerline-optimize-low')
  expect(drawing).not.toContain('powerline-optimize-medium')
  expect(drawing).toContain('"backgroundColor":"#f38ba8"')
  expect(drawing).toContain('"color":"#11111b"')
  await ui.press({ plugin: 'prompt-optimize', key: 'powerline-optimize-high' })
  expect(draft.text).toBe(optimized)
  expect(toasts).toContain('提示词优化中…')
  expect(JSON.stringify(await ui.drawn())).toContain('"backgroundColor":"#acb8ec"')
  await ui.press({ plugin: 'prompt-optimize', key: 'powerline-restore-draft' })
  expect(draft.text).toBe('先解释现有页面的数据加载流程，并指出相关入口。')
  await ui.press({ plugin: 'prompt-optimize', key: 'powerline-optimize-high' })
  const text = optimized + ' 补充测试范围。'
  draft.change(text)
  await $.prompt.change({ text, cursor: text.length, origin: { kind: 'engine' } })
  expect(toasts).toContain('草稿已更新 · 可再次优化')
  expect(await ui.find({ key: 'powerline-restore-draft' })).toBeUndefined()
  await ui.unmount()
})

test('任务重构只回填优化结果，不附加原文且不会发送', async ($, on) => {
  const original = '我感觉项目架构有问题，先看看并给我一些改进的建议，不要修改代码'
  const draft = draftStubs(on, original)
  let submits = 0
  on('prompt.submit', () => { submits++; return { text: '不应发送' } })
  on('model.complete', (_$: unknown, e: { system: string; maxTokens: number }) => {
    expect(e.system.includes('任务意图重构器')).toBe(true)
    expect(e.system.includes('绝不升级为改代码')).toBe(true)
    expect(e.system.includes('技术前提')).toBe(true)
    expect(e.maxTokens).toBe(2048)
    expect((e as any).model).toBe('claude-test')
    expect((e as any).effort).toBe('high')
    expect((e as any).timeoutMs).toBeUndefined()
    return answerWith(rewrite('请先阅读现有项目的架构与关键模块，找出有证据的设计问题、影响范围及替代方案；只分析和提出建议，不要修改代码。请区分已验证事实与待检验假设。'))
  })
  on('session.model', sessionModel)
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe('请先阅读现有项目的架构与关键模块，找出有证据的设计问题、影响范围及替代方案；只分析和提出建议，不要修改代码。请区分已验证事实与待检验假设。')
  expect(draft.text.includes('原始描述')).toBe(false)
  expect(draft.text.includes(original)).toBe(false)
  expect(draft.fills).toBe(1)
  expect(submits).toBe(0)
  expect(await ui.find({ key: 'restore-draft' })).toBeDefined()
  await ui.unmount()
})


test('两种优化复用原稿，PATH 缺少 Node 时 UI 模式用 nvm 查词', async ($, on) => {
  const original = 'iPhone 上底部按钮被那条黑杠挡住了，弹窗底下还能滑'
  const draft = draftStubs(on, original)
  const requests: string[] = []
  const outputs = [
    '检查 iPhone 上按钮被底部遮挡和弹窗下页面滚动的问题。',
    '修复 iPhone 底部按钮的安全区遮挡，并在弹窗打开期间锁定背景页面滚动。',
  ]
  on('fs.read', (_$, e) => {
    expect(e.path.endsWith('/skills/finesse-term/SKILL.md')).toBe(true)
    return { value: '# finesse-term\n按原话对齐术语。' }
  })
  on('env.get', (_$, e) => ({ value: e.name === 'NVM_DIR' ? '/fixture/nvm' : undefined }))
  on('fs.list', (_$, e) => {
    expect(e.path).toBe('/fixture/nvm/versions/node')
    return { value: [
      { name: 'v20.15.0', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
      { name: 'v24.14.0', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
    ] }
  })
  on('process.run', (_$, e) => {
    if (e.argv[0] === 'node') return { deny: 'ENOENT: node' }
    expect(e.argv[0]).toBe('/fixture/nvm/versions/node/v24.14.0/bin/node')
    expect(e.argv[1]?.endsWith('/skills/finesse-term/scripts/term.mjs')).toBe(true)
    expect(e.argv.slice(2)).toEqual([
      'find', '--limit', '2', '--q', ' iPhone 上底部按钮被那条黑杠挡住了', '--q', ' 弹窗底下还能滑',
    ])
    const stdout = JSON.stringify({ ok: true, results: [
      { candidates: [{ id: 'safe-area', pairs: [] }] },
      { candidates: [{ id: 'scroll-lock', pairs: [] }] },
    ] })
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.model', sessionModel)
  on('model.complete', (_$, e) => {
    expect(e.prompt).toBe(original)
    expect(e.maxTokens).toBe(2048)
    expect(e.timeoutMs).toBeUndefined()
    requests.push(e.system ?? '')
    return answerWith(rewrite(outputs[requests.length - 1]))
  })
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe(outputs[0])
  await ui.press({ key: 'optimize-ui' })
  expect(draft.text).toBe(outputs[1])
  expect(requests[0]).not.toContain('finesse-term')
  expect(requests[1]).toContain('# finesse-term\n按原话对齐术语。')
  expect(requests[1]).toContain('"id":"safe-area"')
  expect(requests[1]).toContain('"id":"scroll-lock"')
  expect(requests[1]).toContain('pairs')
  await ui.press({ key: 'restore-draft' })
  expect(draft.text).toBe(original)
  await ui.unmount()
})

test('手动还原可以恢复优化前的原始草稿', async ($, on) => {
  const original = '帮我看看这个后端接口到底是什么原因导致出错'
  const draft = draftStubs(on, original)
  on('model.complete', () => answerWith(rewrite('先定位后端接口报错的实际触发条件和调用链，收集日志与可复现步骤，再分析可能根因；目前不要直接改动代码。')))
  on('session.model', sessionModel)
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  await ui.press({ key: 'restore-draft' })
  expect(draft.text).toBe(original)
  expect(draft.fills).toBe(2)
  await ui.unmount()
})

test('已有清晰表达不必重构，保持草稿', async ($, on) => {
  const original = '按 docs/api.md 第三节实现重试，超时设置为 30 秒'
  const draft = draftStubs(on, original)
  on('model.complete', () => answerWith('IMPROVE_SKIP'))
  on('session.model', sessionModel)
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe(original)
  expect(draft.fills).toBe(0)
  await ui.unmount()
})

test('优化期间用户修改草稿，不会被过时结果覆盖', async ($, on) => {
  const original = '帮我分析这个设计方案，指出可能存在的问题'
  const draft = draftStubs(on, original)
  on('model.complete', () => {
    draft.change(original + '，先不要动任何代码')
    return answerWith(rewrite('调查当前设计方案中的约束与风险，先不要动任何代码，提供改善建议。'))
  })
  on('session.model', sessionModel)
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe(original + '，先不要动任何代码')
  expect(draft.fills).toBe(0)
  await ui.unmount()
})

test('无效响应格式不能替换草稿', async ($, on) => {
  const original = '帮我重新检查一遍这个页面的布局问题'
  const draft = draftStubs(on, original)
  on('model.complete', () => answerWith('任务：直接重写整个页面并删除样式'))
  on('session.model', sessionModel)
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe(original)
  expect(draft.fills).toBe(0)
  await ui.unmount()
})

test('丢失 @ 引用、路径或数字的改写会被拒绝', async ($, on) => {
  const original = '@src/server.ts 不要改旧接口，只调查 timeout=30 的影响'
  const draft = draftStubs(on, original)
  on('model.complete', () => answerWith(rewrite('请先调查当前接口超时问题，收集日志并分析根因，不修改实现。')))
  on('session.model', sessionModel)
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe(original)
  expect(draft.fills).toBe(0)
  await ui.unmount()
})

test('正确保留 @ 引用和数值的改写可以回填', async ($, on) => {
  const original = '@src/server.ts 不要改旧接口，只调查 timeout=30 的影响'
  const draft = draftStubs(on, original)
  on('model.complete', () => answerWith(rewrite('请审查 @src/server.ts 中 timeout=30 的现有行为，先验证超时设置及其影响，不要修改旧接口；给出事实证据与后续建议。')))
  on('session.model', sessionModel)
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe('请审查 @src/server.ts 中 timeout=30 的现有行为，先验证超时设置及其影响，不要修改旧接口；给出事实证据与后续建议。')
  await ui.unmount()
})

test('空草稿不调用模型', async ($, on) => {
  const draft = draftStubs(on, '')
  let calls = 0
  on('model.complete', () => { calls++; return answerWith('IMPROVE_SKIP') })
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(calls).toBe(0)
  expect(draft.fills).toBe(0)
  await ui.unmount()
})

test('Desktop 也能显示两个优化按钮', async ($, on) => {
  const ui = await mount($, on, 'desktop')
  expect(await ui.find({ key: 'optimize-low' })).toBeUndefined()
  expect(await ui.find({ key: 'optimize-medium' })).toBeUndefined()
  expect(await ui.find({ key: 'optimize-ui' })).toBeDefined()
  expect(await ui.find({ key: 'optimize-high' })).toBeDefined()
  await ui.unmount()
})

test('直接 Enter 提交不触发优化模型', async ($, on) => {
  let calls = 0
  on('model.complete', () => { calls++; return answerWith('IMPROVE_SKIP') })
  on('prompt.submit', (_$: unknown, e: { text: string }) => ({ text: e.text }))
  const text = '帮我检查 Spring Boot 接口'
  const result = await $.prompt.submit({ text, origin: { kind: 'composer' as const }, wait: false })
  expect(result.text).toBe(text)
  expect(calls).toBe(0)
})

test('API 499 会明确提示客户端取消，输入不变', async ($, on) => {
  const original = '帮我完善这个架构方案，看看有哪些认知盲区'
  const draft = draftStubs(on, original)
  on('session.model', sessionModel)
  on('model.complete', () => ({
    value: { isAnswered: false, reason: 'api-error', status: 499, error: 'unknown',
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
  }))
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe(original)
  expect(draft.fills).toBe(0)
  expect((await ui.find({ text: /499/ }))?.text.includes('499')).toBe(true)
  await ui.unmount()
})

test('宿主中断时明确提示，原文不变', async ($, on) => {
  const original = '我想让你帮我研究一下项目里的异常处理策略'
  const draft = draftStubs(on, original)
  on('session.model', sessionModel)
  on('model.complete', () => ({
    value: { isAnswered: false, reason: 'aborted',
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
  }))
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect(draft.text).toBe(original)
  expect(draft.fills).toBe(0)
  expect((await ui.find({ text: /优化已中断/ }))?.text.includes('优化已中断')).toBe(true)
  await ui.unmount()
})

test('已回填时显示清晰状态提示，仍然不发送', async ($, on) => {
  const original = '帮我分析项目的技术风险，看看有哪些改进方向'
  draftStubs(on, original)
  on('session.model', sessionModel)
  on('model.complete', () => answerWith(rewrite('先梳理现有模块和依赖，分析技术风险的证据与影响范围，再给出按优先级排序的建议；本次只分析不改代码。')))
  const ui = await mount($, on)
  await ui.press({ key: 'optimize-high' })
  expect((await ui.find({ text: /提示词优化完成/ }))?.text.includes('提示词优化完成')).toBe(true)
  await ui.unmount()
})
