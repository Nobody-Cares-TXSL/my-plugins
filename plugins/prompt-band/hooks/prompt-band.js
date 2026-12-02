const MERGEABLE = ['prompt-optimize', 'development-flow', 'file-diff']

function hasGroup(tree, key) {
  return tree?.props?.key === key || tree?.children?.some(child => hasGroup(child, key))
}

export function register(on) {
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => next(e))

  on('ui.render', { component: 'AbovePromptList' }, ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.bodyColumns < 48) return next(e)
    const band = e.props.rows.find(row => row.plugin === 'prompt-band')
    if (!band) return next(e)
    // Move a row only once its own Mod has contributed its working controls.
    const rows = e.props.rows.filter(row =>
      !MERGEABLE.includes(row.plugin) || !hasGroup(band.tree, 'powerline-' + row.plugin))
    return next({ ...e, props: { ...e.props, rows } })
  })
}
