const MIN_COLUMNS = 48
const FILE_DIFF_COLUMNS = 64
const PICKER_COLUMNS = 80
const CHANGES_COLUMNS = 112

export function register(on) {
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey || e.props.isWorking || e.props.bodyColumns < MIN_COLUMNS) {
      return next(e)
    }
    const present = new Set(e.props.rows.map(row => row.plugin))
    const sources = [
      ['prompt-optimize', () => $.ui.render({ plugin: 'prompt-optimize', component: 'powerlineSegments', props: {} })],
      ['development-flow', () => $.ui.render({ plugin: 'development-flow', component: 'powerlineSegments', props: {} })],
      ['file-diff', () => $.ui.render({ plugin: 'file-diff', component: 'powerlineSegments', props: {} })],
      ['diff-changes', () => $.ui.render({ plugin: 'diff-changes', component: 'powerlineSegments', props: {extra:e.props.bodyColumns>=CHANGES_COLUMNS} })],
      ['prompts', () => $.ui.render({ plugin: 'prompts', component: 'powerlineSegments', props: {} })],
    ]
    const groups = await Promise.all(sources
      .filter(([plugin]) => {
        // The component picker is available even before the first change.
        if (plugin === 'diff-changes') return !e.props.view?.agentId && e.props.bodyColumns >= PICKER_COLUMNS
        if (plugin === 'prompts') return true
        return present.has(plugin) && (plugin !== 'file-diff' || e.props.bodyColumns >= FILE_DIFF_COLUMNS)
      })
      .map(async ([plugin, render]) => ({ plugin, tree: await render() })))

    const segments = []
    const merged = new Set()
    for (const { plugin, tree } of groups) {
      // powerlineSegments returns a Box of segments, each with a background and a native button.
      if (tree.type !== 'Box' || !tree.children?.length) continue
      segments.push(...tree.children)
      merged.add(plugin)
    }
    if (!segments.length) return next(e)

    const rows = e.props.rows.filter(row => !merged.has(row.plugin))
    const rest = await next({ ...e, props: { ...e.props, rows } })
    const { Box, Text } = $.ui.resolve(e)
    const strip = []
    let previousColor
    for (const segment of segments) {
      const color = segment.props.backgroundColor
      strip.push(previousColor
        ? Text({ color: previousColor, backgroundColor: color, children: ['\ue0b0'] })
        : Text({ color, children: ['\ue0b6'] }), segment)
      previousColor = color
    }
    strip.push(Text({ color: previousColor, children: ['\ue0b4'] }))
    return Box({ flexDirection: 'column', children: [
      Box({ flexDirection: 'row', flexWrap: 'nowrap', children: strip }),
      rest,
    ] })
  })
}
